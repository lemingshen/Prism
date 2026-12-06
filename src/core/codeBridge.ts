/**
 * Pure TypeScript Core Engine for Epic 34 — Paper ↔ Code Repository Companion (`/code-bridge`)
 * (`FR-34.1`, `FR-34.2`, `FR-34.3`).
 *
 * Responsibilities (zero Zotero/DOM/Node dependencies — 100% Vitest testable):
 * 1. Extract & rank official GitHub / Hugging Face repository URLs from paper metadata & PDF text
 *    while filtering out third-party framework/library links (PyTorch, NumPy, Transformers, etc.).
 * 2. Prioritize repository file trees (README, configs, core algorithmic source files) under a
 *    strict character/token budget.
 * 3. Deterministically extract hyperparameters from YAML / JSON / Python config files with exact
 *    line numbers and cross-check them against paper text to catch seeded discrepancies.
 * 4. Build grounded LLM synthesis messages and parse/verify structured `CodeBridgeReport` outputs
 *    (validating both real repo file line snippets AND `[p. N]` PDF citation anchors).
 * 5. Sanitize persisted reports for cross-device `PaperChatStore` sync and export clean Markdown.
 */

import { findBestPageMatchInBundle } from "./citations";
import { parseResilientJsonObject } from "./mathTableAudit";
import type {
  CitationAnchor,
  CodeBridgeDiscoverySource,
  CodeBridgeEquationMapping,
  CodeBridgeHyperparamItem,
  CodeBridgeHyperparamStatus,
  CodeBridgeIssueHint,
  CodeBridgeRepoFile,
  CodeBridgeRepoHost,
  CodeBridgeReport,
  CodeBridgeReproReadiness,
  DetectedCodeRepo,
  LlmChatMessage,
} from "./types";
import { createUuid } from "./uiHelpers";

export interface CodeBridgePageTextInput {
  pageNumber: number;
  text: string;
}

export interface CodeBridgePdfLinkInput {
  url: string;
  anchorText?: string;
  pageNumber?: number;
}

export interface CodeBridgeProjectPageCandidate {
  url: string;
  /** Direct `https://github.com/owner/repo` or `https://gitlab.com/owner/repo` hint when URL is `owner.github.io/repo` */
  inferredRepoUrl?: string;
  score: number;
  pageNumber?: number;
}

export interface CodeBridgeTreeEntry {
  path: string;
  size?: number;
  type?: "blob" | "tree" | "file" | "directory";
}

export interface ParsedCodeRepoUrl {
  host: CodeBridgeRepoHost;
  owner: string;
  name: string;
  /** Canonical repo key: `owner/repo` for GitHub, or `owner/repo`, `datasets/owner/repo`, `spaces/owner/repo` for HF */
  canonicalId: string;
  /** Hugging Face resource kind when `host === "huggingface"` */
  hfKind?: "model" | "dataset" | "space";
  url: string;
  label: string;
  branch?: string;
}

export interface DeterministicConfigParam {
  canonicalKey: string;
  displayName: string;
  category: string;
  rawValue: string;
  numericValue?: number;
  filePath: string;
  lineNumber: number;
}

// ── Third-Party Framework & Generic Library Filter ───────────────────────────

/**
 * Well-known ML/scientific frameworks, runtimes, and generic utility repositories routinely cited
 * in papers' Implementation Details or References sections. Excluded unless the paper title itself
 * explicitly names the repository (e.g., "PyTorch: An Imperative Style...").
 */
const THIRD_PARTY_LIBRARY_REPOS = new Set<string>([
  "pytorch/pytorch",
  "pytorch/vision",
  "pytorch/audio",
  "pytorch/text",
  "pytorch/torchtune",
  "pytorch/fairseq",
  "tensorflow/tensorflow",
  "tensorflow/models",
  "tensorflow/datasets",
  "keras-team/keras",
  "huggingface/transformers",
  "huggingface/diffusers",
  "huggingface/accelerate",
  "huggingface/datasets",
  "huggingface/peft",
  "huggingface/trl",
  "huggingface/tokenizers",
  "huggingface/safetensors",
  "huggingface/hub",
  "huggingface/huggingface_hub",
  "huggingface/timm",
  "rwightman/pytorch-image-models",
  "timm/pytorch-image-models",
  "numpy/numpy",
  "scipy/scipy",
  "scikit-learn/scikit-learn",
  "pandas-dev/pandas",
  "matplotlib/matplotlib",
  "seaborn/seaborn",
  "mwaskom/seaborn",
  "jax-ml/jax",
  "google/jax",
  "google/flax",
  "deepmind/dm-haiku",
  "google-deepmind/optax",
  "openai/gym",
  "farama-foundation/gymnasium",
  "openai/tiktoken",
  "openai/triton",
  "triton-lang/triton",
  "wandb/wandb",
  "lightning-ai/pytorch-lightning",
  "lightning-ai/lightning",
  "pytorchlightning/pytorch-lightning",
  "nvidia/apex",
  "nvidia/nccl",
  "nvidia/megatron-lm",
  "nvidia/tensorrt",
  "nvidia/cuda-samples",
  "dao-AILab/flash-attention".toLowerCase(),
  "deepspeedai/deepspeed",
  "microsoft/deepspeed",
  "microsoft/onnxruntime",
  "onnx/onnx",
  "facebookresearch/faiss",
  "facebookresearch/hydra",
  "facebookresearch/fvcore",
  "facebookresearch/detectron2",
  "facebookresearch/fairseq",
  "facebookresearch/xformers",
  "google-research/bert",
  "google/sentencepiece",
  "google/protobuf",
  "ultralytics/yolov5",
  "ultralytics/ultralytics",
  "open-mmlab/mmcv",
  "open-mmlab/mmdetection",
  "open-mmlab/mmengine",
  "vllm-project/vllm",
  "sgl-project/sglang",
  "stanfordnlp/stanfordnlp",
  "explosion/spacy",
  "nltk/nltk",
  "biopython/biopython",
  "rdkit/rdkit",
  "pyg-team/pytorch_geometric",
  "dmlc/dgl",
  "ray-project/ray",
  "mlflow/mlflow",
  "optuna/optuna",
  "hydra/hydra",
  "conda/conda",
  "pypa/pip",
  "python/cpython",
  "rust-lang/rust",
  "llvm/llvm-project",
  "opencv/opencv",
  "cython/cython",
  "pybind/pybind11",
  "pytest-dev/pytest",
  "pre-commit/pre-commit",
  "docker/docker",
  "docker/compose",
  "git/git",
  "jupyter/notebook",
  "jupyterlab/jupyterlab",
  "tqdm/tqdm",
  "pydantic/pydantic",
  "fastapi/fastapi",
  "pallets/flask",
  "psf/requests",
  "aio-libs/aiohttp",
  "einops/einops",
  "arogozhnikov/einops",
  "albumentations-team/albumentations",
  "kornia/kornia",
  "open-compass/opencompass",
  "eleutherai/lm-evaluation-harness",
]);

const GITHUB_RESERVED_OWNERS = new Set([
  "topics",
  "explore",
  "settings",
  "features",
  "login",
  "signup",
  "join",
  "pricing",
  "marketplace",
  "orgs",
  "organizations",
  "notifications",
  "issues",
  "pulls",
  "search",
  "about",
  "security",
  "sponsors",
  "collections",
  "events",
  "trending",
  "site",
  "contact",
  "enterprise",
  "apps",
  "codespaces",
]);

const HF_RESERVED_FIRST_SEGMENTS = new Set([
  "docs",
  "blog",
  "papers",
  "models",
  "tasks",
  "pricing",
  "enterprise",
  "settings",
  "login",
  "join",
  "organizations",
  "collections",
  "posts",
  "discuss",
  "learn",
  "course",
  "chat",
  "inference-endpoints",
]);

const GITLAB_RESERVED_FIRST_SEGMENTS = new Set([
  "users",
  "explore",
  "help",
  "dashboard",
  "admin",
  "projects",
  "groups",
  "snippets",
  "search",
  "sign_in",
  "sign_up",
  "about",
  "pricing",
  "features",
  "topics",
  "public",
  "api",
  "-",
]);

const CODEBERG_RESERVED_OWNERS = new Set([
  "explore",
  "user",
  "org",
  "api",
  "assets",
  "avatars",
  "milestones",
  "notifications",
  "repo",
  "issues",
  "pulls",
  "admin",
]);

const BITBUCKET_RESERVED_OWNERS = new Set([
  "account",
  "dashboard",
  "product",
  "site",
  "repo",
  "snippets",
  "workspaces",
  "features",
  "enterprise",
  "blog",
]);

const QUICK_CODE_REPO_HOST_RE =
  /(?:github\.com|gitlab\.com|huggingface\.co|hf\.co|codeberg\.org|bitbucket\.org|raw\.githubusercontent\.com)/i;

const NON_PROJECT_PAGE_HOSTS = new Set([
  "doi.org",
  "dx.doi.org",
  "arxiv.org",
  "ar5iv.labs.arxiv.org",
  "export.arxiv.org",
  "alphaxiv.org",
  "orcid.org",
  "creativecommons.org",
  "ieee.org",
  "ieeexplore.ieee.org",
  "acm.org",
  "dl.acm.org",
  "springer.com",
  "link.springer.com",
  "sciencedirect.com",
  "elsevier.com",
  "nature.com",
  "science.org",
  "wiley.com",
  "onlinelibrary.wiley.com",
  "tandfonline.com",
  "sagepub.com",
  "mdpi.com",
  "frontiersin.org",
  "plos.org",
  "pnas.org",
  "biorxiv.org",
  "medrxiv.org",
  "chemrxiv.org",
  "ssrn.com",
  "openreview.net",
  "proceedings.mlr.press",
  "proceedings.neurips.cc",
  "papers.nips.cc",
  "aclanthology.org",
  "openaccess.thecvf.com",
  "ojs.aaai.org",
  "semanticscholar.org",
  "openalex.org",
  "scholar.google.com",
  "pubmed.ncbi.nlm.nih.gov",
  "ncbi.nlm.nih.gov",
  "europepmc.org",
  "crossref.org",
  "zenodo.org",
  "figshare.com",
  "wikipedia.org",
  "en.wikipedia.org",
  "twitter.com",
  "x.com",
  "youtube.com",
  "youtu.be",
  "linkedin.com",
  "facebook.com",
  "instagram.com",
  "reddit.com",
  "discord.gg",
  "discord.com",
  "t.me",
  "medium.com",
  "substack.com",
  "google.com",
  "docs.google.com",
  "drive.google.com",
  "forms.gle",
  "creativecommons.org",
  "w3.org",
  "apache.org",
  "opensource.org",
  "spdx.org",
]);

export function hasQuickCodeRepoHint(text: string): boolean {
  return Boolean(text && QUICK_CODE_REPO_HOST_RE.test(text));
}

export function normalizeCodeBridgeHost(raw: unknown): CodeBridgeRepoHost {
  switch (raw) {
    case "gitlab":
    case "huggingface":
    case "codeberg":
    case "bitbucket":
      return raw;
    default:
      return "github";
  }
}

export function getCodeBridgeHostDisplayName(host: CodeBridgeRepoHost): string {
  switch (host) {
    case "gitlab":
      return "GitLab";
    case "huggingface":
      return "Hugging Face";
    case "codeberg":
      return "Codeberg";
    case "bitbucket":
      return "Bitbucket";
    default:
      return "GitHub";
  }
}

const TITLE_STOPWORDS = new Set([
  "a",
  "an",
  "the",
  "of",
  "for",
  "in",
  "on",
  "to",
  "with",
  "and",
  "or",
  "by",
  "via",
  "from",
  "at",
  "as",
  "is",
  "are",
  "be",
  "using",
  "based",
  "towards",
  "toward",
  "learning",
  "model",
  "models",
  "neural",
  "network",
  "networks",
  "deep",
  "large",
  "language",
  "paper",
  "study",
  "analysis",
  "method",
  "approach",
  "system",
  "framework",
  "efficient",
  "fast",
  "improved",
  "novel",
  "new",
]);

function cleanShortString(value: unknown, maxLen: number): string {
  if (typeof value !== "string") return "";
  return value.replace(/\s+/g, " ").trim().slice(0, maxLen);
}

function cleanMultilineString(value: unknown, maxLen: number): string {
  if (typeof value !== "string") return "";
  return value.replace(/\r\n/g, "\n").trim().slice(0, maxLen);
}

function finitePositiveInt(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value) && value >= 1) {
    return Math.floor(value);
  }
  if (typeof value === "string" && /^\d+$/.test(value.trim())) {
    const n = Number(value.trim());
    if (Number.isFinite(n) && n >= 1) return Math.floor(n);
  }
  return undefined;
}

// ── 1. URL Parsing & Official Repository Discovery ───────────────────────────

/**
 * Parses a raw GitHub, GitLab, Hugging Face (`huggingface.co` / `hf.co`), Codeberg, or Bitbucket
 * URL into a normalized canonical repository descriptor.
 * Handles trailing punctuation, PDF kerning spaces around `/`, `.git` suffixes, `/tree/<branch>`,
 * `/blob/<branch>/...`, GitLab nested subgroups (`group/sub/repo`), and Hugging Face
 * `models` / `datasets` / `spaces` URLs.
 */
export function parseCodeRepoUrl(rawUrl: string): ParsedCodeRepoUrl | null {
  if (!rawUrl || typeof rawUrl !== "string") return null;
  let cleaned = rawUrl
    .trim()
    .replace(/^[<([{'"`]+/, "")
    .replace(/[.,;:!?)\]}>'"`]+$/g, "")
    .replace(/\u200b|\u00ad/g, "")
    // Repair kerning spaces around slashes inside URLs extracted from PDF text layers
    .replace(/\s*\/\s*/g, "/");

  if (!cleaned) return null;
  if (!/^https?:\/\//i.test(cleaned)) {
    if (
      /^(?:www\.)?(?:github\.com|gitlab\.com|huggingface\.co|hf\.co|codeberg\.org|bitbucket\.org|raw\.githubusercontent\.com)\//i.test(
        cleaned,
      )
    ) {
      cleaned = `https://${cleaned}`;
    } else {
      return null;
    }
  }

  let parsed: URL;
  try {
    parsed = new URL(cleaned);
  } catch {
    return null;
  }

  const hostLower = parsed.hostname.toLowerCase().replace(/^www\./, "");
  let segments: string[];
  try {
    segments = parsed.pathname
      .split("/")
      .map((s) => {
        try {
          return decodeURIComponent(s).trim();
        } catch {
          return s.trim();
        }
      })
      .filter(Boolean);
  } catch {
    return null;
  }

  if (hostLower === "github.com" || hostLower === "raw.githubusercontent.com") {
    if (segments.length < 2) return null;
    const owner = segments[0]!;
    const repo = segments[1]!.replace(/\.git$/i, "").replace(/[.,;:!?)\]}>'"`]+$/g, "");
    if (!owner || !repo) return null;
    if (GITHUB_RESERVED_OWNERS.has(owner.toLowerCase())) return null;
    if (!/^[A-Za-z0-9_.-]+$/.test(owner) || !/^[A-Za-z0-9_.-]+$/.test(repo)) return null;
    if (repo === "." || repo === "..") return null;
    // Ignore GitHub profile README or generic meta pages
    if (repo.toLowerCase() === "issues" || repo.toLowerCase() === "pulls") return null;

    let branch: string | undefined;
    if (hostLower === "raw.githubusercontent.com") {
      if (segments.length >= 3 && segments[2] && /^[A-Za-z0-9_.-]+$/.test(segments[2])) {
        branch = segments[2];
      }
    } else if (
      segments.length >= 4 &&
      (segments[2] === "tree" || segments[2] === "blob") &&
      segments[3] &&
      /^[A-Za-z0-9_./-]+$/.test(segments[3])
    ) {
      branch = segments[3];
    }

    const canonicalId = `${owner}/${repo}`;
    return {
      host: "github",
      owner,
      name: repo,
      canonicalId,
      url: `https://github.com/${owner}/${repo}`,
      label: canonicalId,
      branch,
    };
  }

  if (hostLower === "gitlab.com") {
    if (segments.length < 2) return null;
    if (GITLAB_RESERVED_FIRST_SEGMENTS.has(segments[0]!.toLowerCase())) return null;
    const dashIdx = segments.indexOf("-");
    const rawRepoPath = dashIdx >= 0 ? segments.slice(0, dashIdx) : segments.slice(0, 4);
    // Trim trailing GitLab meta route segments when `/-/` wasn't used (e.g. `/owner/repo/blob/main/...`)
    const metaRouteIdx = rawRepoPath.findIndex(
      (seg, idx) =>
        idx >= 2 &&
        /^(?:tree|blob|raw|issues|merge_requests|releases|tags|commits|wikis|pipelines)$/i.test(seg),
    );
    const repoSegments =
      metaRouteIdx >= 2 ? rawRepoPath.slice(0, metaRouteIdx) : rawRepoPath;
    if (repoSegments.length < 2) return null;

    const cleanedSegments = repoSegments.map((seg, idx) =>
      idx === repoSegments.length - 1
        ? seg.replace(/\.git$/i, "").replace(/[.,;:!?)\]}>'"`]+$/g, "")
        : seg,
    );
    if (cleanedSegments.some((s) => !s || s === "." || s === ".." || !/^[A-Za-z0-9_.-]+$/.test(s))) {
      return null;
    }

    const repo = cleanedSegments[cleanedSegments.length - 1]!;
    const owner = cleanedSegments.slice(0, -1).join("/");
    let branch: string | undefined;
    if (
      dashIdx >= 2 &&
      segments.length >= dashIdx + 3 &&
      (segments[dashIdx + 1] === "tree" || segments[dashIdx + 1] === "blob") &&
      segments[dashIdx + 2] &&
      /^[A-Za-z0-9_.-]+$/.test(segments[dashIdx + 2]!)
    ) {
      branch = segments[dashIdx + 2];
    } else if (
      metaRouteIdx >= 2 &&
      (segments[metaRouteIdx] === "tree" || segments[metaRouteIdx] === "blob") &&
      segments[metaRouteIdx + 1] &&
      /^[A-Za-z0-9_.-]+$/.test(segments[metaRouteIdx + 1]!)
    ) {
      branch = segments[metaRouteIdx + 1];
    }

    const canonicalId = cleanedSegments.join("/");
    return {
      host: "gitlab",
      owner,
      name: repo,
      canonicalId,
      url: `https://gitlab.com/${canonicalId}`,
      label: canonicalId,
      branch,
    };
  }

  if (hostLower === "huggingface.co" || hostLower === "hf.co") {
    if (segments.length < 2) return null;
    const first = segments[0]!.toLowerCase();
    if (HF_RESERVED_FIRST_SEGMENTS.has(first)) return null;

    let hfKind: "model" | "dataset" | "space" = "model";
    let owner: string;
    let repo: string;
    let nextIdx: number;

    if (first === "datasets" || first === "spaces") {
      if (segments.length < 3) return null;
      hfKind = first === "datasets" ? "dataset" : "space";
      owner = segments[1]!;
      repo = segments[2]!;
      nextIdx = 3;
    } else {
      owner = segments[0]!;
      repo = segments[1]!;
      nextIdx = 2;
    }

    repo = repo.replace(/\.git$/i, "").replace(/[.,;:!?)\]}>'"`]+$/g, "");
    if (!owner || !repo) return null;
    if (!/^[A-Za-z0-9_.-]+$/.test(owner) || !/^[A-Za-z0-9_.-]+$/.test(repo)) return null;

    let branch: string | undefined;
    if (
      segments.length >= nextIdx + 2 &&
      (segments[nextIdx] === "tree" ||
        segments[nextIdx] === "blob" ||
        segments[nextIdx] === "resolve") &&
      segments[nextIdx + 1]
    ) {
      branch = segments[nextIdx + 1];
    }

    const prefix = hfKind === "model" ? "" : `${hfKind}s/`;
    const canonicalId = `${prefix}${owner}/${repo}`;
    return {
      host: "huggingface",
      owner,
      name: repo,
      canonicalId,
      hfKind,
      url: `https://huggingface.co/${canonicalId}`,
      label: canonicalId,
      branch,
    };
  }

  if (hostLower === "codeberg.org") {
    if (segments.length < 2) return null;
    const owner = segments[0]!;
    const repo = segments[1]!.replace(/\.git$/i, "").replace(/[.,;:!?)\]}>'"`]+$/g, "");
    if (!owner || !repo) return null;
    if (CODEBERG_RESERVED_OWNERS.has(owner.toLowerCase())) return null;
    if (!/^[A-Za-z0-9_.-]+$/.test(owner) || !/^[A-Za-z0-9_.-]+$/.test(repo)) return null;
    if (repo === "." || repo === "..") return null;

    let branch: string | undefined;
    if (
      segments.length >= 5 &&
      segments[2] === "src" &&
      segments[3] === "branch" &&
      segments[4] &&
      /^[A-Za-z0-9_.-]+$/.test(segments[4])
    ) {
      branch = segments[4];
    }

    const canonicalId = `${owner}/${repo}`;
    return {
      host: "codeberg",
      owner,
      name: repo,
      canonicalId,
      url: `https://codeberg.org/${canonicalId}`,
      label: canonicalId,
      branch,
    };
  }

  if (hostLower === "bitbucket.org") {
    if (segments.length < 2) return null;
    const owner = segments[0]!;
    const repo = segments[1]!.replace(/\.git$/i, "").replace(/[.,;:!?)\]}>'"`]+$/g, "");
    if (!owner || !repo) return null;
    if (BITBUCKET_RESERVED_OWNERS.has(owner.toLowerCase())) return null;
    if (!/^[A-Za-z0-9_.-]+$/.test(owner) || !/^[A-Za-z0-9_.-]+$/.test(repo)) return null;
    if (repo === "." || repo === "..") return null;

    let branch: string | undefined;
    if (
      segments.length >= 4 &&
      segments[2] === "src" &&
      segments[3] &&
      /^[A-Za-z0-9_.-]+$/.test(segments[3])
    ) {
      branch = segments[3];
    }

    const canonicalId = `${owner}/${repo}`;
    return {
      host: "bitbucket",
      owner,
      name: repo,
      canonicalId,
      url: `https://bitbucket.org/${canonicalId}`,
      label: canonicalId,
      branch,
    };
  }

  return null;
}

function extractTitleTokensAndAcronym(title: string): {
  tokens: Set<string>;
  acronym: string;
  normalizedTitle: string;
} {
  const normalizedTitle = (title || "").toLowerCase();
  const rawWords = normalizedTitle
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter((w) => w.length >= 2 && !TITLE_STOPWORDS.has(w));
  const tokens = new Set(rawWords);
  // Also collect hyphen/colon-prefixed method names like "LoRA: Low-Rank..." or "FlashAttention-2"
  const colonPrefix = (title || "").split(/[:—–-]/)[0]?.trim() ?? "";
  if (colonPrefix && colonPrefix.length <= 28) {
    const compact = colonPrefix.toLowerCase().replace(/[^a-z0-9]/g, "");
    if (compact.length >= 3) tokens.add(compact);
  }
  const acronym = rawWords
    .slice(0, 6)
    .map((w) => w[0] ?? "")
    .join("");
  return { tokens, acronym, normalizedTitle };
}

function isThirdPartyLibraryRepo(parsed: ParsedCodeRepoUrl, paperTitle: string): boolean {
  const key = `${parsed.owner}/${parsed.name}`.toLowerCase();
  if (!THIRD_PARTY_LIBRARY_REPOS.has(key)) {
    return false;
  }
  // Allow if the paper itself IS the paper introducing this library (e.g., "PyTorch: ..." or "FlashAttention: ...")
  const repoToken = parsed.name.toLowerCase().replace(/[^a-z0-9]/g, "");
  const titleHead = (paperTitle || "")
    .slice(0, 60)
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
  if (repoToken.length >= 4 && titleHead.startsWith(repoToken)) {
    return false;
  }
  const firstSegment = (paperTitle || "").split(/[:—–]/)[0]?.toLowerCase() ?? "";
  if (repoToken.length >= 4 && firstSegment.replace(/[^a-z0-9]/g, "") === repoToken) {
    return false;
  }
  return true;
}

function findRawRepoUrlMatches(text: string): Array<{ raw: string; index: number }> {
  if (!text) return [];
  const hostPattern =
    "(?:github\\.com|gitlab\\.com|huggingface\\.co|hf\\.co|codeberg\\.org|bitbucket\\.org|raw\\.githubusercontent\\.com)";
  // Join line-broken URLs common in two-column LaTeX PDFs:
  // "https://github.com/owner-\nrepo" AND "https://github.com/owner/\nrepo"
  const rejoined = text
    .replace(
      new RegExp(
        `((?:https?:\\/\\/)?(?:www\\.)?${hostPattern}\\/[^\\s\\])}"'<>]*[-/])\\s*\\n\\s*([A-Za-z0-9_./-]+)`,
        "gi",
      ),
      "$1$2",
    )
    // Repair kerning spaces around slashes right after a recognized code host
    .replace(
      new RegExp(
        `((?:https?:\\/\\/)?(?:www\\.)?${hostPattern})\\s*\\/\\s*([A-Za-z0-9_.-]+)\\s*\\/\\s*([A-Za-z0-9_.-]+)`,
        "gi",
      ),
      "$1/$2/$3",
    );
  const regex = new RegExp(
    `(?:https?:\\/\\/)?(?:www\\.)?${hostPattern}\\/[A-Za-z0-9_.-]+(?:\\/[A-Za-z0-9_.-]+){1,5}`,
    "gi",
  );
  const out: Array<{ raw: string; index: number }> = [];
  let m: RegExpExecArray | null;
  while ((m = regex.exec(rejoined)) !== null) {
    out.push({ raw: m[0], index: m.index });
  }
  return out;
}

function unescapePdfLiteralString(raw: string): string {
  let out = "";
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i]!;
    if (ch === "\\" && i + 1 < raw.length) {
      const next = raw[i + 1]!;
      if (next === "\n" || next === "\r") {
        // Line continuation inside a PDF literal string
        if (next === "\r" && raw[i + 2] === "\n") i += 2;
        else i += 1;
        continue;
      }
      if (next === "n") {
        out += "\n";
        i += 1;
        continue;
      }
      if (next === "r") {
        out += "\r";
        i += 1;
        continue;
      }
      if (next === "t") {
        out += "\t";
        i += 1;
        continue;
      }
      if (/[0-7]/.test(next)) {
        const oct = raw.slice(i + 1, i + 4).match(/^[0-7]{1,3}/)?.[0] ?? next;
        out += String.fromCharCode(parseInt(oct, 8));
        i += oct.length;
        continue;
      }
      out += next;
      i += 1;
      continue;
    }
    out += ch;
  }
  return out;
}

function decodePdfHexString(hexRaw: string): string {
  const hex = hexRaw.replace(/\s+/g, "");
  if (hex.length < 4) return "";
  const padded = hex.length % 2 === 1 ? `${hex}0` : hex;
  // UTF-16BE BOM (`FEFF`)
  if (/^feff/i.test(padded) && padded.length >= 8) {
    let out = "";
    for (let i = 4; i + 3 < padded.length; i += 4) {
      out += String.fromCharCode(parseInt(padded.slice(i, i + 4), 16));
    }
    return out;
  }
  let out = "";
  for (let i = 0; i + 1 < padded.length; i += 2) {
    const code = parseInt(padded.slice(i, i + 2), 16);
    if (code >= 0x20 && code <= 0x7e) {
      out += String.fromCharCode(code);
    }
  }
  return out;
}

/**
 * Pure-TS binary PDF `/URI (...)` and `/URI <hex>` hyperlink annotation extractor.
 * Recovers clickable links like LaTeX `\href{https://github.com/owner/repo}{Code}` whose URL
 * never appears in visible PDF text — even when the PDF is not open in Zotero Reader.
 */
export function extractUriLinksFromPdfBytes(bytes: Uint8Array, maxLinks = 200): string[] {
  if (!bytes || bytes.length < 32) return [];
  const seen = new Set<string>();
  const out: string[] = [];

  const pushCandidate = (raw: string) => {
    const trimmed = raw
      .replace(/[\r\n\t]+/g, "")
      .trim()
      .replace(/[.,;:!?)\]}>'"`]+$/g, "");
    if (!/^https?:\/\/[^\s<>]{4,400}$/i.test(trimmed)) return;
    if (seen.has(trimmed)) return;
    seen.add(trimmed);
    out.push(trimmed);
  };

  // Scan in overlapping Latin-1 chunks to avoid blowing peak string memory on large PDFs
  const chunkSize = 262_144;
  const overlap = 512;
  const literalRe = /\/URI\s*\(((?:\\.|[^\\)]){8,512})\)/g;
  const hexRe = /\/URI\s*<([0-9A-Fa-f\s]{16,1024})>/g;

  for (let offset = 0; offset < bytes.length && out.length < maxLinks; offset += chunkSize - overlap) {
    const end = Math.min(bytes.length, offset + chunkSize);
    const slice = bytes.subarray(offset, end);
    // Decode Latin-1 in small blocks so `String.fromCharCode` never overflows stack
    const parts: string[] = [];
    for (let i = 0; i < slice.length; i += 8192) {
      parts.push(String.fromCharCode(...slice.subarray(i, Math.min(slice.length, i + 8192))));
    }
    const text = parts.join("");

    literalRe.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = literalRe.exec(text)) !== null && out.length < maxLinks) {
      pushCandidate(unescapePdfLiteralString(m[1] ?? ""));
    }

    hexRe.lastIndex = 0;
    while ((m = hexRe.exec(text)) !== null && out.length < maxLinks) {
      pushCandidate(decodePdfHexString(m[1] ?? ""));
    }

    if (end >= bytes.length) break;
  }

  return out;
}

/**
 * Extracts `<a href>` and bare repository URLs from a fetched project page HTML document
 * (zero DOM dependency).
 */
export function extractRepoLinksFromHtml(
  html: string,
  baseUrl?: string,
): Array<{ url: string; anchorText: string }> {
  if (!html) return [];
  const results: Array<{ url: string; anchorText: string }> = [];
  const seen = new Set<string>();

  const resolveUrl = (href: string): string | null => {
    const cleaned = href.trim().replace(/&amp;/gi, "&");
    if (!cleaned || /^(?:javascript|mailto|tel|#):/i.test(cleaned)) return null;
    try {
      const resolved = baseUrl ? new URL(cleaned, baseUrl).toString() : cleaned;
      return /^https?:\/\//i.test(resolved) ? resolved : null;
    } catch {
      return /^https?:\/\//i.test(cleaned) ? cleaned : null;
    }
  };

  const anchorRe = /<a\b[^>]*\bhref\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s>]+))[^>]*>([\s\S]*?)<\/a>/gi;
  const seenUrls = new Set<string>();
  let m: RegExpExecArray | null;
  while ((m = anchorRe.exec(html)) !== null) {
    const rawHref = m[1] ?? m[2] ?? m[3] ?? "";
    const resolved = resolveUrl(rawHref);
    if (!resolved || !QUICK_CODE_REPO_HOST_RE.test(resolved)) continue;
    const anchorText = (m[4] ?? "")
      .replace(/<[^>]+>/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 120);
    const key = `${resolved}::${anchorText.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    seenUrls.add(resolved.replace(/\/+$/, "").toLowerCase());
    results.push({ url: resolved, anchorText });
  }

  // Also check bare code repo URLs in plain text / JSON-LD / meta tags (skipping URLs already found in `<a>`)
  for (const match of findRawRepoUrlMatches(html)) {
    const parsed = parseCodeRepoUrl(match.raw);
    if (!parsed) continue;
    const normUrl = parsed.url.replace(/\/+$/, "").toLowerCase();
    if (seenUrls.has(normUrl)) continue;
    seenUrls.add(normUrl);
    const ctx = html
      .slice(Math.max(0, match.index - 80), match.index + match.raw.length + 80)
      .replace(/<[^>]+>/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 140);
    results.push({ url: parsed.url, anchorText: ctx });
  }

  return results.slice(0, 24);
}

/**
 * Extracts a canonical arXiv identifier (`2405.12345` or `cs/0601001`) from Zotero metadata,
 * DOI (`10.48550/arXiv.2405.12345`), PDF links, or the opening pages of a paper.
 */
export function extractArxivIdFromPaper(input: {
  url?: string;
  doi?: string;
  extra?: string;
  abstractNote?: string;
  pages?: readonly CodeBridgePageTextInput[];
  pdfLinks?: readonly CodeBridgePdfLinkInput[];
}): string | null {
  const candidates: string[] = [];
  if (input.url) candidates.push(input.url);
  if (input.doi) candidates.push(input.doi);
  if (input.extra) candidates.push(input.extra);
  if (input.abstractNote) candidates.push(input.abstractNote);
  for (const link of input.pdfLinks ?? []) {
    if (link.url) candidates.push(link.url);
  }
  for (const page of (input.pages ?? []).slice(0, 2)) {
    if (page.text) candidates.push(page.text.slice(0, 2500));
  }

  const patterns = [
    /arxiv\.org\/(?:abs|pdf|html)\/(\d{4}\.\d{4,5}|[a-z-]+(?:\.[a-z-]+)?\/\d{7})(?:v\d+)?/i,
    /10\.48550\/arxiv\.(\d{4}\.\d{4,5})/i,
    /\barxiv\s*[:/]\s*(\d{4}\.\d{4,5}|[a-z-]+(?:\.[a-z-]+)?\/\d{7})(?:v\d+)?/i,
  ];
  for (const text of candidates) {
    for (const re of patterns) {
      const m = text.match(re);
      if (m?.[1]) {
        return m[1].toLowerCase();
      }
    }
  }
  return null;
}

/**
 * Finds likely official paper Project Page URLs (e.g. `https://owner.github.io/my-paper/` or
 * URLs next to "Project page:" / "Website:" / "Code:" on pages 1–2 or in PDF link annotations)
 * so Prism can follow the project page to locate the official GitHub / GitLab / HF repository.
 */
export function extractProjectPageCandidates(input: {
  url?: string;
  extra?: string;
  abstractNote?: string;
  notesText?: string;
  title?: string;
  authors?: string[];
  pages?: readonly CodeBridgePageTextInput[];
  pdfLinks?: readonly CodeBridgePdfLinkInput[];
}): CodeBridgeProjectPageCandidate[] {
  const titleInfo = extractTitleTokensAndAcronym(input.title ?? "");
  const bestByUrl = new Map<string, CodeBridgeProjectPageCandidate>();

  const considerPageUrl = (rawUrl: string, contextText: string, pageNumber?: number) => {
    const cleaned = rawUrl
      .trim()
      .replace(/^[<([{'"`]+/, "")
      .replace(/[.,;:!?)\]}>'"`]+$/g, "");
    if (!/^https?:\/\//i.test(cleaned)) return;
    // Skip direct code hosts (already handled by `extractCodeRepoCandidates`)
    if (QUICK_CODE_REPO_HOST_RE.test(cleaned)) return;

    let parsed: URL;
    try {
      parsed = new URL(cleaned);
    } catch {
      return;
    }
    const host = parsed.hostname.toLowerCase().replace(/^www\./, "");
    if (!host || !host.includes(".")) return;
    if (NON_PROJECT_PAGE_HOSTS.has(host)) return;
    for (const blocked of NON_PROJECT_PAGE_HOSTS) {
      if (host.endsWith(`.${blocked}`)) return;
    }
    if (/\.(?:pdf|png|jpe?g|gif|svg|mp4|zip|tar|gz|bib|txt)$/i.test(parsed.pathname)) {
      return;
    }

    let score = 0;
    let inferredRepoUrl: string | undefined;

    // `owner.github.io/repo` or `owner.gitlab.io/repo` is an exceptionally strong project page signal
    const ghPagesMatch = host.match(/^([a-z0-9-]+)\.github\.io$/i);
    const glPagesMatch = host.match(/^([a-z0-9-]+)\.gitlab\.io$/i);
    const pathSegs = parsed.pathname.split("/").filter(Boolean);
    if (ghPagesMatch?.[1]) {
      score += 0.65;
      if (pathSegs[0] && /^[A-Za-z0-9_.-]+$/.test(pathSegs[0])) {
        inferredRepoUrl = `https://github.com/${ghPagesMatch[1]}/${pathSegs[0]}`;
        score += 0.12;
      }
    } else if (glPagesMatch?.[1]) {
      score += 0.62;
      if (pathSegs[0] && /^[A-Za-z0-9_.-]+$/.test(pathSegs[0])) {
        inferredRepoUrl = `https://gitlab.com/${glPagesMatch[1]}/${pathSegs[0]}`;
        score += 0.1;
      }
    }

    const lowerCtx = contextText.toLowerCase();
    if (
      /\b(?:project\s*(?:page|website|site|url|home)|homepage|web\s*page|code\s*(?:and|&|is|available)|official\s*(?:page|site|website|code)|demo|open[- ]?source|released\s+at)\b/i.test(
        lowerCtx,
      )
    ) {
      score += 0.42;
    }

    if (pageNumber && pageNumber <= 2) {
      score += 0.14;
    }

    // Check host / path token overlap with paper title
    const urlTokens = `${host} ${parsed.pathname}`
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, " ")
      .trim()
      .split(/\s+/)
      .filter((w) => w.length >= 3);
    let overlap = 0;
    for (const tok of urlTokens) {
      if (titleInfo.tokens.has(tok) || (titleInfo.acronym.length >= 3 && tok === titleInfo.acronym)) {
        overlap += 1;
      }
    }
    if (overlap >= 1) {
      score += Math.min(0.24, overlap * 0.14);
    }

    if (score < 0.45) return;

    const normalizedUrl = parsed.toString();
    const existing = bestByUrl.get(normalizedUrl);
    if (!existing || score > existing.score) {
      bestByUrl.set(normalizedUrl, {
        url: normalizedUrl,
        inferredRepoUrl,
        score: Number(Math.min(0.99, score).toFixed(3)),
        pageNumber: pageNumber ?? existing?.pageNumber,
      });
    }
  };

  const urlRe = /https?:\/\/[^\s\])}"'<>]+/gi;
  const scanBlock = (text: string | undefined, pageNumber?: number) => {
    if (!text) return;
    urlRe.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = urlRe.exec(text)) !== null) {
      const ctx = text.slice(Math.max(0, m.index - 120), m.index + m[0].length + 120);
      considerPageUrl(m[0], ctx, pageNumber);
    }
  };

  scanBlock(input.extra);
  scanBlock(input.abstractNote);
  scanBlock(input.notesText);
  if (input.url && /github\.io|gitlab\.io/i.test(input.url)) {
    considerPageUrl(input.url, `project page ${input.url}`);
  }
  for (const link of input.pdfLinks ?? []) {
    if (!link.url) continue;
    considerPageUrl(link.url, link.anchorText || "project page", link.pageNumber ?? 1);
  }
  for (const page of (input.pages ?? []).slice(0, 3)) {
    scanBlock(page.text, page.pageNumber);
  }

  return Array.from(bestByUrl.values())
    .sort((a, b) => b.score - a.score)
    .slice(0, 4);
}

/**
 * Validates GitHub Search API repository candidates against the paper's arXiv ID, title tokens,
 * and author surnames so search fallback never attaches an unrelated repository.
 */
export function filterVerifiedGitHubSearchCandidates(
  items: ReadonlyArray<{
    html_url?: string;
    full_name?: string;
    description?: string | null;
    homepage?: string | null;
    fork?: boolean;
    stargazers_count?: number;
  }>,
  context: {
    paperTitle: string;
    arxivId?: string | null;
    authors?: string[];
  },
): DetectedCodeRepo[] {
  const titleInfo = extractTitleTokensAndAcronym(context.paperTitle);
  const arxivLower = context.arxivId?.toLowerCase() ?? "";
  const authorSurnames = new Set<string>(
    (context.authors ?? [])
      .map((a) => a.toLowerCase().replace(/[^a-z]/g, ""))
      .filter((a) => a.length >= 3),
  );

  const out: DetectedCodeRepo[] = [];
  for (const item of items) {
    if (!item.html_url) continue;
    const parsed = parseCodeRepoUrl(item.html_url);
    if (!parsed || isThirdPartyLibraryRepo(parsed, context.paperTitle)) continue;

    const desc = String(item.description ?? "");
    const homepage = String(item.homepage ?? "");
    const haystack = `${parsed.canonicalId} ${desc} ${homepage}`.toLowerCase();

    let score = 0;
    const matchedArxiv = Boolean(arxivLower && haystack.includes(arxivLower));
    if (matchedArxiv) {
      score += 0.72;
    }

    // Check title prefix / method acronym & distinctive token overlap
    const repoCompact = parsed.name.toLowerCase().replace(/[^a-z0-9]/g, "");
    const colonPrefix = (context.paperTitle || "").split(/[:—–]/)[0]?.trim() ?? "";
    const prefixCompact = colonPrefix.toLowerCase().replace(/[^a-z0-9]/g, "");

    if (
      prefixCompact.length >= 4 &&
      prefixCompact.length <= 28 &&
      (repoCompact === prefixCompact ||
        repoCompact.includes(prefixCompact) ||
        desc.toLowerCase().includes(colonPrefix.toLowerCase()))
    ) {
      score += 0.42;
    }

    let tokenHits = 0;
    for (const tok of titleInfo.tokens) {
      if (tok.length >= 3 && haystack.includes(tok)) {
        tokenHits += 1;
      }
    }
    const tokenRatio = titleInfo.tokens.size > 0 ? tokenHits / titleInfo.tokens.size : 0;
    if (tokenHits >= 3 && tokenRatio >= 0.45) {
      score += 0.36;
    } else if (tokenHits >= 2 && tokenRatio >= 0.6) {
      score += 0.28;
    }

    if (/\bofficial\b|\bpaper\b|\barxiv\b|\bimplementation\b/i.test(desc)) {
      score += 0.1;
    }
    for (const surname of authorSurnames) {
      if (parsed.owner.toLowerCase().includes(surname)) {
        score += 0.14;
        break;
      }
    }
    if (item.fork) {
      score -= 0.18;
    }
    if (typeof item.stargazers_count === "number" && item.stargazers_count >= 10) {
      score += 0.05;
    }

    // Require strong verification (either exact arXiv ID or high title relevance)
    if (!matchedArxiv && score < 0.62) continue;

    out.push({
      url: parsed.url,
      canonicalId: parsed.canonicalId,
      host: parsed.host,
      owner: parsed.owner,
      name: parsed.name,
      branch: parsed.branch,
      label: parsed.label,
      source: "github_search",
      confidence: Number(Math.max(0.5, Math.min(0.95, score)).toFixed(3)),
    });
  }

  return out.sort((a, b) => b.confidence - a.confidence).slice(0, 4);
}

function scoreContextSnippet(
  snippet: string,
  parsed: ParsedCodeRepoUrl,
  titleInfo: { tokens: Set<string>; acronym: string; normalizedTitle: string },
  authorSurnames: Set<string>,
  source: CodeBridgeDiscoverySource,
  pageNumber?: number,
  totalPages?: number,
  inReferencesSection?: boolean,
): number {
  let score = 0;

  // Base score by discovery source
  switch (source) {
    case "user":
      score += 1.0;
      break;
    case "url":
      score += 0.65;
      break;
    case "extra":
      score += 0.62;
      break;
    case "abstract":
      score += 0.58;
      break;
    case "note":
      score += 0.6;
      break;
    case "pdf_link":
      score += 0.56;
      break;
    case "project_page":
      score += 0.58;
      break;
    case "hf_papers":
      score += 0.72;
      break;
    case "arxiv":
      score += 0.64;
      break;
    case "pdf":
      score += 0.42;
      break;
    case "openalex":
      score += 0.48;
      break;
    case "github_search":
      score += 0.52;
      break;
    case "local":
      score += 1.0;
      break;
  }

  const lowerCtx = snippet.toLowerCase();

  // Official intent phrases nearby (also catches PDF link anchor labels like "Code", "GitHub", "GitLab")
  if (
    /\b(?:our\s+(?:code|implementation|repo|repository|model|weights)|official\s+(?:code|implementation|repo|repository)|code\s+(?:is\s+)?(?:publicly\s+)?available|source\s+code\s+(?:is\s+)?available|released\s+(?:at|on)|project\s+page|to\s+reproduce|reproducibility|open[- ]?sourced\s+at)\b/i.test(
      lowerCtx,
    ) ||
    ((source === "pdf_link" || source === "project_page") &&
      /\b(?:code|github|gitlab|codeberg|bitbucket|hugging\s*face|repo|repository|source|weights|checkpoint|implementation)\b/i.test(
        lowerCtx,
      ))
  ) {
    score += 0.26;
  }

  // Negative baseline / third-party cues nearby
  if (
    /\b(?:implemented\s+(?:in|with|using)|built\s+(?:on|with|upon)|baseline\s+(?:from|code)|we\s+use\s+(?:the\s+)?(?:public|official)?|adapted\s+from|borrowed\s+from|following\s+the\s+implementation|library\s+at|package\s+at)\b/i.test(
      lowerCtx,
    )
  ) {
    score -= 0.26;
  }

  // Page position weighting (Page 1-2 footnotes/abstract/intro are strongly favored)
  if (pageNumber && totalPages && totalPages > 0) {
    if (pageNumber <= 2) {
      score += 0.14;
    } else if (inReferencesSection) {
      score -= 0.28;
    } else if (pageNumber >= totalPages - 1 && totalPages >= 6) {
      score -= 0.08;
    }
  }

  // Token & acronym overlap between repo name/owner and paper title
  const repoCompact = parsed.name.toLowerCase().replace(/[^a-z0-9]/g, "");
  const repoWords = parsed.name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter((w) => w.length >= 2);
  let matchedTokens = 0;
  for (const w of repoWords) {
    if (titleInfo.tokens.has(w)) {
      matchedTokens += 1;
    }
  }
  if (repoCompact.length >= 3 && titleInfo.tokens.has(repoCompact)) {
    score += 0.24;
  } else if (matchedTokens >= 2) {
    score += 0.2;
  } else if (matchedTokens === 1) {
    score += 0.12;
  }
  if (
    titleInfo.acronym.length >= 3 &&
    (repoCompact === titleInfo.acronym || repoCompact.includes(titleInfo.acronym))
  ) {
    score += 0.14;
  }

  // Author surname match in owner handle (e.g. github.com/jsmith/my-method)
  const ownerLower = parsed.owner.toLowerCase();
  for (const surname of authorSurnames) {
    if (surname.length >= 3 && ownerLower.includes(surname)) {
      score += 0.14;
      break;
    }
  }

  // Slight preference for source-code hosting platforms over HF dataset-only links when both appear
  if (
    parsed.host === "github" ||
    parsed.host === "gitlab" ||
    parsed.host === "codeberg" ||
    parsed.host === "bitbucket"
  ) {
    score += 0.04;
  } else if (parsed.hfKind === "dataset") {
    score -= 0.06;
  }

  return Math.max(0.05, Math.min(0.99, Number(score.toFixed(3))));
}

/**
 * Extracts and ranks candidate official GitHub, GitLab, Hugging Face, Codeberg, and Bitbucket
 * repositories from paper metadata, Zotero notes/linked attachments, PDF clickable link
 * annotations (`\href{...}{Code}`), and full PDF pages while filtering out third-party libraries.
 */
export function extractCodeRepoCandidates(input: {
  overrideRepoUrl?: string;
  url?: string;
  extra?: string;
  abstractNote?: string;
  notesText?: string;
  title?: string;
  authors?: string[];
  pages?: readonly CodeBridgePageTextInput[];
  pdfLinks?: readonly CodeBridgePdfLinkInput[];
  projectPageLinks?: ReadonlyArray<{ url: string; anchorText?: string }>;
}): DetectedCodeRepo[] {
  const title = input.title ?? "";
  const titleInfo = extractTitleTokensAndAcronym(title);
  const authorSurnames = new Set<string>(
    (input.authors ?? [])
      .map((a) => a.toLowerCase().replace(/[^a-z]/g, ""))
      .filter((a) => a.length >= 3),
  );

  const bestByKey = new Map<string, DetectedCodeRepo>();

  const consider = (
    rawUrl: string,
    source: CodeBridgeDiscoverySource,
    contextSnippet: string,
    pageNumber?: number,
    totalPages?: number,
    inReferencesSection?: boolean,
  ) => {
    const parsed = parseCodeRepoUrl(rawUrl);
    if (!parsed) return;
    // Never filter out an explicit user-supplied URL
    if (source !== "user" && isThirdPartyLibraryRepo(parsed, title)) {
      return;
    }
    const confidence =
      source === "user"
        ? 1
        : scoreContextSnippet(
            contextSnippet,
            parsed,
            titleInfo,
            authorSurnames,
            source,
            pageNumber,
            totalPages,
            inReferencesSection,
          );
    const mapKey = `${parsed.host}:${parsed.canonicalId.toLowerCase()}`;
    const existing = bestByKey.get(mapKey);
    if (!existing || confidence > existing.confidence) {
      bestByKey.set(mapKey, {
        url: parsed.url,
        canonicalId: parsed.canonicalId,
        host: parsed.host,
        owner: parsed.owner,
        name: parsed.name,
        branch: parsed.branch ?? existing?.branch,
        label: parsed.label,
        source,
        confidence,
        pageNumber: pageNumber ?? existing?.pageNumber,
      });
    }
  };

  if (input.overrideRepoUrl?.trim()) {
    consider(input.overrideRepoUrl.trim(), "user", input.overrideRepoUrl.trim());
  }

  if (input.url?.trim()) {
    for (const m of findRawRepoUrlMatches(input.url)) {
      consider(m.raw, "url", input.url);
    }
  }

  if (input.extra?.trim()) {
    for (const m of findRawRepoUrlMatches(input.extra)) {
      const ctx = input.extra.slice(Math.max(0, m.index - 120), m.index + m.raw.length + 120);
      consider(m.raw, "extra", ctx);
    }
  }

  if (input.abstractNote?.trim()) {
    for (const m of findRawRepoUrlMatches(input.abstractNote)) {
      const ctx = input.abstractNote.slice(
        Math.max(0, m.index - 140),
        m.index + m.raw.length + 140,
      );
      consider(m.raw, "abstract", ctx);
    }
  }

  if (input.notesText?.trim()) {
    for (const m of findRawRepoUrlMatches(input.notesText)) {
      const ctx = input.notesText.slice(Math.max(0, m.index - 140), m.index + m.raw.length + 140);
      consider(m.raw, "note", ctx);
    }
  }

  const pages = input.pages ?? [];
  const totalPages = pages.length;

  for (const link of input.pdfLinks ?? []) {
    if (!link.url) continue;
    consider(
      link.url,
      "pdf_link",
      link.anchorText ? `${link.anchorText} ${link.url}` : link.url,
      link.pageNumber,
      totalPages || undefined,
      false,
    );
  }

  for (const pLink of input.projectPageLinks ?? []) {
    if (!pLink.url) continue;
    consider(
      pLink.url,
      "project_page",
      pLink.anchorText ? `project page ${pLink.anchorText}` : `project page ${pLink.url}`,
    );
  }

  let reachedReferences = false;
  for (const page of pages) {
    const text = page.text ?? "";
    const refHeadingIdx = text.search(/(?:^|\n)\s*(?:\d+\.?\s*)?(?:references|bibliography)\s*(?:\n|$)/i);
    const pageMatches = findRawRepoUrlMatches(text);
    for (const m of pageMatches) {
      const inRef =
        reachedReferences || (refHeadingIdx >= 0 && m.index > refHeadingIdx);
      const ctx = text.slice(Math.max(0, m.index - 160), m.index + m.raw.length + 160);
      consider(m.raw, "pdf", ctx, page.pageNumber, totalPages, inRef);
    }
    if (refHeadingIdx >= 0 && page.pageNumber >= Math.max(2, Math.floor(totalPages * 0.55))) {
      reachedReferences = true;
    }
  }

  return Array.from(bestByKey.values()).sort((a, b) => b.confidence - a.confidence);
}

/**
 * Fast synchronous metadata/note/link detector for `contextDetector.ts` so the Sidebar Context Bar
 * can immediately show a crisp `Code Repo` pill without waiting for full PDF extraction.
 */
export function extractPrimaryCodeRepoFromMetadata(meta: {
  url?: string | null;
  extra?: string | null;
  abstractNote?: string | null;
  notesText?: string | null;
  pdfLinks?: readonly CodeBridgePdfLinkInput[];
  title?: string | null;
  authors?: string[];
}): DetectedCodeRepo | null {
  const candidates = extractCodeRepoCandidates({
    url: meta.url ?? undefined,
    extra: meta.extra ?? undefined,
    abstractNote: meta.abstractNote ?? undefined,
    notesText: meta.notesText ?? undefined,
    pdfLinks: meta.pdfLinks,
    title: meta.title ?? undefined,
    authors: meta.authors,
  });
  const top = candidates[0];
  if (!top || top.confidence < 0.45) return null;
  return top;
}

// ── 2. Repository File Tree Prioritization & Language Inference ──────────────

const IGNORED_PATH_PATTERNS: RegExp[] = [
  /(?:^|\/)(?:\.git|node_modules|__pycache__|\.venv|venv|dist|build|target|\.next|\.cache|vendor|third_party)\//i,
  /(?:^|\/)(?:assets|images|imgs|figures|figs|media|static|videos|gifs|screenshots|thumbnails|fonts|icons)\//i,
  /\.(?:png|jpe?g|gif|webp|svg|ico|bmp|tiff?|pdf|mp4|webm|mov|mp3|wav|ogg|zip|tar|gz|bz2|xz|7z|rar|whl|egg|so|dylib|dll|exe|bin|pt|pth|ckpt|safetensors|onnx|pb|h5|hdf5|pkl|pickle|npy|npz|parquet|arrow|feather|sqlite|db|ttf|otf|woff2?|eot|pyc|pyo|class|o|a|jar|war|min\.js|min\.css|map)$/i,
  /(?:^|\/)(?:package-lock\.json|yarn\.lock|pnpm-lock\.yaml|poetry\.lock|cargo\.lock|uv\.lock|pipfile\.lock|composer\.lock|gemfile\.lock)$/i,
];

const SOURCE_EXTENSIONS = new Set([
  "py",
  "ts",
  "tsx",
  "js",
  "jsx",
  "cpp",
  "cc",
  "cxx",
  "c",
  "h",
  "hpp",
  "cu",
  "cuh",
  "rs",
  "jl",
  "r",
  "go",
  "java",
  "scala",
  "m",
  "sh",
  "bash",
]);

const CONFIG_EXTENSIONS = new Set(["yaml", "yml", "json", "toml", "ini", "cfg", "conf", "txt"]);

export function inferCodeLanguage(filePath: string): string {
  const ext = (filePath.split(".").pop() ?? "").toLowerCase();
  const base = (filePath.split("/").pop() ?? "").toLowerCase();
  if (base === "dockerfile") return "dockerfile";
  if (base === "makefile") return "makefile";
  switch (ext) {
    case "py":
      return "python";
    case "ts":
    case "tsx":
      return "typescript";
    case "js":
    case "jsx":
    case "mjs":
    case "cjs":
      return "javascript";
    case "yaml":
    case "yml":
      return "yaml";
    case "json":
      return "json";
    case "toml":
      return "ini";
    case "cpp":
    case "cc":
    case "cxx":
    case "hpp":
    case "cu":
    case "cuh":
      return "cpp";
    case "c":
    case "h":
      return "c";
    case "rs":
      return "rust";
    case "jl":
      return "julia";
    case "r":
      return "r";
    case "go":
      return "go";
    case "java":
      return "java";
    case "sh":
    case "bash":
      return "bash";
    case "md":
    case "rst":
      return "markdown";
    default:
      return "plaintext";
  }
}

export function buildRepoFileLineUrl(
  repo: { host: CodeBridgeRepoHost; canonicalId: string; branch: string },
  filePath: string,
  startLine?: number,
  endLine?: number,
): string {
  const cleanPath = filePath.replace(/^\/+/, "");
  const encodedPath = cleanPath
    .split("/")
    .map((seg) => encodeURIComponent(seg))
    .join("/");
  const encodedBranch = repo.branch
    .split("/")
    .map((seg) => encodeURIComponent(seg))
    .join("/");

  let base: string;
  switch (repo.host) {
    case "gitlab":
      base = `https://gitlab.com/${repo.canonicalId}/-/blob/${encodedBranch}/${encodedPath}`;
      break;
    case "huggingface":
      base = `https://huggingface.co/${repo.canonicalId}/blob/${encodedBranch}/${encodedPath}`;
      break;
    case "codeberg":
      base = `https://codeberg.org/${repo.canonicalId}/src/branch/${encodedBranch}/${encodedPath}`;
      break;
    case "bitbucket":
      base = `https://bitbucket.org/${repo.canonicalId}/src/${encodedBranch}/${encodedPath}`;
      break;
    default:
      base = `https://github.com/${repo.canonicalId}/blob/${encodedBranch}/${encodedPath}`;
      break;
  }

  if (!startLine || startLine < 1) return base;
  const s = Math.floor(startLine);
  const e = endLine && endLine > s ? Math.floor(endLine) : undefined;
  if (repo.host === "gitlab") {
    return e ? `${base}#L${s}-${e}` : `${base}#L${s}`;
  }
  if (repo.host === "bitbucket") {
    return e ? `${base}#lines-${s}:${e}` : `${base}#lines-${s}`;
  }
  return e ? `${base}#L${s}-L${e}` : `${base}#L${s}`;
}

/**
 * Ranks repository files so README, dependency manifests, YAML/JSON hyperparameter configs,
 * and core algorithmic source modules (model/loss/train/attention/etc.) are fetched first under
 * a strict file-count and size budget (`FR-34.1`).
 */
export function prioritizeRepoFiles(
  entries: readonly CodeBridgeTreeEntry[],
  options?: {
    paperTitle?: string;
    focusHint?: string;
    maxFiles?: number;
    maxFileSizeBytes?: number;
  },
): CodeBridgeTreeEntry[] {
  const maxFiles = Math.max(1, Math.min(24, options?.maxFiles ?? 14));
  const maxFileSizeBytes = options?.maxFileSizeBytes ?? 140_000;

  const keywords = new Set<string>();
  const seedText = `${options?.paperTitle ?? ""} ${options?.focusHint ?? ""}`.toLowerCase();
  for (const w of seedText.replace(/[^a-z0-9_]+/g, " ").split(/\s+/)) {
    if (w.length >= 3 && !TITLE_STOPWORDS.has(w)) {
      keywords.add(w);
    }
  }

  const scored: Array<{ entry: CodeBridgeTreeEntry; score: number }> = [];

  for (const entry of entries) {
    if (!entry.path) continue;
    if (entry.type && entry.type !== "blob" && entry.type !== "file") continue;
    if (typeof entry.size === "number" && entry.size > maxFileSizeBytes) continue;
    if (IGNORED_PATH_PATTERNS.some((re) => re.test(entry.path))) continue;

    const lowerPath = entry.path.toLowerCase();
    const parts = lowerPath.split("/");
    const fileName = parts[parts.length - 1] ?? "";
    const ext = fileName.includes(".") ? (fileName.split(".").pop() ?? "") : "";
    const depth = parts.length - 1;

    let score = 0;

    // 1. README / model card
    if (/^readme(?:\.(?:md|rst|txt))?$/i.test(fileName) && depth <= 1) {
      score += 120 - depth * 10;
    } else if (fileName === "model_card.md" && depth <= 1) {
      score += 110;
    }

    // 2. Dependency & project manifests
    if (
      depth <= 1 &&
      (fileName === "pyproject.toml" ||
        fileName === "requirements.txt" ||
        fileName === "environment.yml" ||
        fileName === "environment.yaml" ||
        fileName === "setup.py" ||
        fileName === "cargo.toml" ||
        fileName === "package.json")
    ) {
      score += 92;
    }

    // 3. Config & hyperparameter files
    const isConfigDir = parts.some((p) =>
      ["config", "configs", "conf", "hparams", "params", "exp", "experiments"].includes(p),
    );
    if (ext === "yaml" || ext === "yml" || ext === "toml") {
      score += isConfigDir ? 88 : 66;
      if (/default|base|main|train|config|hparam|model/i.test(fileName)) {
        score += 14;
      }
    } else if (ext === "json") {
      if (
        /config|hparam|param|args|model|generation_config|training_args/i.test(fileName) ||
        isConfigDir
      ) {
        score += 78;
      } else {
        score += 12; // Skip giant data JSONs unless config-like
      }
    }

    // 4. Core algorithmic source code
    if (SOURCE_EXTENSIONS.has(ext)) {
      score += 48;
      if (
        /(?:^|[/_-])(?:model|models|net|network|loss|losses|criterion|train|trainer|engine|optim|optimizer|scheduler|attention|transformer|block|layer|layers|module|modules|encoder|decoder|diffusion|sampler|algo|algorithm|method|core|architecture|arch|main|run|args|config|options|hparams)(?:[._/-]|$)/i.test(
          lowerPath,
        )
      ) {
        score += 36;
      }
      if (fileName === "__init__.py" && (entry.size ?? 0) < 400) {
        score -= 35;
      }
    } else if (!CONFIG_EXTENSIONS.has(ext) && score === 0) {
      // Skip unknown text/markdown files that are neither README, config, nor source
      continue;
    }

    // Keyword boost from paper title / user focus hint
    for (const kw of keywords) {
      if (lowerPath.includes(kw)) {
        score += 18;
      }
    }

    // Penalties for tests, docs, examples, CI workflows, notebooks
    if (parts.some((p) => ["test", "tests", "testing", "__tests__", "spec"].includes(p))) {
      score -= 32;
    }
    if (parts.some((p) => ["docs", "doc", "examples", "demo", "scripts", ".github"].includes(p))) {
      score -= 14;
    }
    if (depth >= 4) {
      score -= (depth - 3) * 6;
    }
    if (typeof entry.size === "number" && entry.size > 40_000) {
      score -= 10;
    }

    if (score > 15) {
      scored.push({ entry, score });
    }
  }

  scored.sort((a, b) => b.score - a.score || a.entry.path.localeCompare(b.entry.path));

  // Ensure balanced mix: keep at most 4 YAML/JSON configs so source files aren't crowded out
  const selected: CodeBridgeTreeEntry[] = [];
  let configCount = 0;
  for (const item of scored) {
    if (selected.length >= maxFiles) break;
    const ext = (item.entry.path.split(".").pop() ?? "").toLowerCase();
    const isCfg = ext === "yaml" || ext === "yml" || ext === "json";
    if (isCfg) {
      if (configCount >= 4) continue;
      configCount += 1;
    }
    selected.push(item.entry);
  }
  return selected;
}

/**
 * Truncates raw file content cleanly along line boundaries while keeping total line count accurate.
 */
export function buildBoundedRepoFile(
  path: string,
  rawContent: string,
  options?: { maxChars?: number; url?: string; sizeBytes?: number },
): CodeBridgeRepoFile {
  const maxChars = options?.maxChars ?? 9_000;
  const normalized = rawContent.replace(/\r\n/g, "\n");
  const allLines = normalized.split("\n");
  const lineCount = allLines.length;
  const language = inferCodeLanguage(path);

  if (normalized.length <= maxChars) {
    return {
      path,
      language,
      lineCount,
      sizeBytes: options?.sizeBytes ?? normalized.length,
      url: options?.url,
      content: normalized,
      truncated: false,
    };
  }

  let acc = "";
  for (let i = 0; i < allLines.length; i += 1) {
    const nextLine = (i === 0 ? "" : "\n") + allLines[i]!;
    if (acc.length + nextLine.length > maxChars) break;
    acc += nextLine;
  }
  return {
    path,
    language,
    lineCount,
    sizeBytes: options?.sizeBytes ?? normalized.length,
    url: options?.url,
    content: acc,
    truncated: true,
  };
}

// ── 3. Deterministic Hyperparameter Extraction & Paper vs. Code Audit ────────

interface HyperparamSpec {
  canonicalKey: string;
  displayName: string;
  category: string;
  codeKeys: RegExp;
  paperPatterns: RegExp[];
  kind: "number" | "string";
  /** Flag as "undocumented" if found in code but completely absent in the paper */
  flagIfUndocumented: boolean;
}

const HYPERPARAM_SPECS: HyperparamSpec[] = [
  {
    canonicalKey: "learning_rate",
    displayName: "Learning Rate",
    category: "Optimizer",
    codeKeys: /^(?:lr|learning_rate|base_lr|init_lr|peak_lr|max_lr)$/i,
    paperPatterns: [
      /\b(?:learning\s+rate|initial\s+learning\s+rate|peak\s+learning\s+rate|base\s+learning\s+rate|lr)\b[^.\n]{0,45}?(?:=|of|is|to|at|:|\||&|\s)\s*(10\s*\^?\s*\{?\s*-\d+\s*\}?|[0-9]+(?:\.[0-9]+)?(?:\s*(?:[×x*]\s*10\s*\^?\s*\{?\s*-?\d+\s*\}?|e[+-]?\d+))?)/i,
    ],
    kind: "number",
    flagIfUndocumented: true,
  },
  {
    canonicalKey: "batch_size",
    displayName: "Batch Size",
    category: "Training",
    codeKeys: /^(?:batch_size|train_batch_size|global_batch_size|per_device_train_batch_size|bsz)$/i,
    paperPatterns: [
      /\b(?:mini-?batch\s+size|global\s+batch\s+size|effective\s+batch\s+size|batch\s+size)\b[^.\n]{0,36}?(?:=|of|is|to|:|\||&|\s)\s*(\d+(?:,\d{3})*)\b/i,
    ],
    kind: "number",
    flagIfUndocumented: true,
  },
  {
    canonicalKey: "weight_decay",
    displayName: "Weight Decay",
    category: "Regularization",
    codeKeys: /^(?:weight_decay|wd|l2_reg)$/i,
    paperPatterns: [
      /\b(?:weight\s+decay)\b[^.\n]{0,36}?(?:=|of|is|to|:|\||&|\s)\s*(10\s*\^?\s*\{?\s*-\d+\s*\}?|[0-9]+(?:\.[0-9]+)?(?:\s*(?:[×x*]\s*10\s*\^?\s*\{?\s*-?\d+\s*\}?|e[+-]?\d+))?)/i,
    ],
    kind: "number",
    flagIfUndocumented: true,
  },
  {
    canonicalKey: "epochs",
    displayName: "Training Epochs",
    category: "Training",
    codeKeys: /^(?:epochs|num_epochs|max_epochs|n_epochs|num_train_epochs)$/i,
    paperPatterns: [
      /\b(?:train(?:ed|ing)?\s+(?:for|over)|for)\s+(\d{1,5})\s+epochs\b/i,
      /\b(?:number\s+of\s+epochs|epochs)\b[^.\n]{0,24}?(?:=|of|is|:|\s)\s*(\d{1,5})\b/i,
    ],
    kind: "number",
    flagIfUndocumented: false,
  },
  {
    canonicalKey: "dropout",
    displayName: "Dropout Rate",
    category: "Regularization",
    codeKeys: /^(?:dropout|dropout_rate|drop_rate|attn_dropout|hidden_dropout_prob)$/i,
    paperPatterns: [
      /\b(?:dropout(?:\s+rate|\s+probability)?)\b[^.\n]{0,32}?(?:=|of|is|to|:|\s)\s*(0?\.\d+)\b/i,
    ],
    kind: "number",
    flagIfUndocumented: true,
  },
  {
    canonicalKey: "warmup_steps",
    displayName: "Warmup Steps",
    category: "Schedule",
    codeKeys: /^(?:warmup_steps|num_warmup_steps|lr_warmup_steps)$/i,
    paperPatterns: [
      /\b(?:warm-?up\s+(?:for|of|steps)?)\b[^.\n]{0,28}?(\d+(?:,\d{3})*)\s*(?:steps|iterations)\b/i,
      /\b(?:warmup_steps|warm-?up\s+steps)\b[^.\n]{0,24}?(?:=|of|is|:|\s)\s*(\d+(?:,\d{3})*)\b/i,
    ],
    kind: "number",
    flagIfUndocumented: true,
  },
  {
    canonicalKey: "grad_clip",
    displayName: "Gradient Clipping",
    category: "Optimization",
    codeKeys: /^(?:grad_clip|max_grad_norm|clip_grad_norm|gradient_clip_val|clip_norm)$/i,
    paperPatterns: [
      /\b(?:gradient\s+clip(?:ping)?|grad\s+clip|clip(?:ped)?\s+(?:the\s+)?gradient\s+norm)\b[^.\n]{0,40}?(?:=|to|at|of|is|:|\s)\s*([0-9]+(?:\.[0-9]+)?)\b/i,
    ],
    kind: "number",
    flagIfUndocumented: true,
  },
  {
    canonicalKey: "label_smoothing",
    displayName: "Label Smoothing",
    category: "Regularization",
    codeKeys: /^(?:label_smoothing|smoothing)$/i,
    paperPatterns: [
      /\b(?:label\s+smoothing)\b[^.\n]{0,32}?(?:=|of|is|to|:|\s)\s*(0?\.\d+)\b/i,
    ],
    kind: "number",
    flagIfUndocumented: true,
  },
  {
    canonicalKey: "ema_decay",
    displayName: "EMA Decay",
    category: "Training",
    codeKeys: /^(?:ema_decay|ema_rate)$/i,
    paperPatterns: [
      /\b(?:ema|exponential\s+moving\s+average)\b[^.\n]{0,42}?(?:decay|rate|=|of|with)\s*(?:of\s+)?(0\.9\d+)\b/i,
    ],
    kind: "number",
    flagIfUndocumented: true,
  },
  {
    canonicalKey: "optimizer",
    displayName: "Optimizer",
    category: "Optimizer",
    codeKeys: /^(?:optimizer|optim|opt|optimizer_name|optim_type)$/i,
    paperPatterns: [
      /\b(?:use|using|with|trained\s+with|optimize[ds]?\s+with|optimizer)\b[^.\n]{0,30}?\b(AdamW|Adam|SGD|RMSprop|Adafactor|Lion|LAMB|LARS)\b/i,
    ],
    kind: "string",
    flagIfUndocumented: false,
  },
  {
    canonicalKey: "hidden_size",
    displayName: "Hidden Dimension",
    category: "Architecture",
    codeKeys: /^(?:hidden_size|hidden_dim|d_model|embed_dim|dim)$/i,
    paperPatterns: [
      /\b(?:hidden\s+(?:size|dimension|dim)|d_model|model\s+dimension|embedding\s+dimension)\b[^.\n]{0,28}?(?:=|of|is|to|:|\s)\s*(\d{2,5})\b/i,
    ],
    kind: "number",
    flagIfUndocumented: false,
  },
  {
    canonicalKey: "num_heads",
    displayName: "Attention Heads",
    category: "Architecture",
    codeKeys: /^(?:num_heads|n_head|n_heads|num_attention_heads)$/i,
    paperPatterns: [
      /\b(?:attention\s+heads|number\s+of\s+heads|heads)\b[^.\n]{0,24}?(?:=|of|is|:|\s)\s*(\d{1,3})\b/i,
      /\b(\d{1,3})\s+attention\s+heads\b/i,
    ],
    kind: "number",
    flagIfUndocumented: false,
  },
  {
    canonicalKey: "num_layers",
    displayName: "Layer Count",
    category: "Architecture",
    codeKeys: /^(?:num_layers|n_layer|n_layers|num_hidden_layers|depth)$/i,
    paperPatterns: [
      /\b(?:number\s+of\s+layers|transformer\s+layers|layers)\b[^.\n]{0,24}?(?:=|of|is|:|\s)\s*(\d{1,3})\b/i,
      /\b(\d{1,3})\s+(?:transformer|encoder|decoder)?\s*layers\b/i,
    ],
    kind: "number",
    flagIfUndocumented: false,
  },
];

/**
 * Parses standard numeric & scientific notation strings including LaTeX/Unicode variants like
 * `1e-4`, `3.5e-5`, `1 × 10^{-4}`, `10^-4`, `0.0001`, and `1,024`.
 */
export function parseScientificNumber(raw: string): number | undefined {
  if (!raw || typeof raw !== "string") return undefined;
  const cleaned = raw.trim().replace(/,/g, "");
  // Standard float or e-notation
  if (/^-?\d+(?:\.\d+)?(?:e[+-]?\d+)?$/i.test(cleaned)) {
    const n = Number(cleaned);
    return Number.isFinite(n) ? n : undefined;
  }
  // "a × 10^{-b}" or "a x 10^-b"
  const multMatch = cleaned.match(
    /^(-?\d+(?:\.\d+)?)\s*[×x*]\s*10\s*\^?\s*\{?\s*([+-]?\d+)\s*\}?$/i,
  );
  if (multMatch?.[1] && multMatch[2]) {
    const base = Number(multMatch[1]);
    const exp = Number(multMatch[2]);
    const val = base * Math.pow(10, exp);
    return Number.isFinite(val) ? val : undefined;
  }
  // Bare "10^{-b}"
  const powMatch = cleaned.match(/^10\s*\^?\s*\{?\s*([+-]?\d+)\s*\}?$/i);
  if (powMatch?.[1]) {
    const val = Math.pow(10, Number(powMatch[1]));
    return Number.isFinite(val) ? val : undefined;
  }
  return undefined;
}

function numbersRoughlyEqual(a: number, b: number): boolean {
  if (a === b) return true;
  const scale = Math.max(Math.abs(a), Math.abs(b), 1e-12);
  return Math.abs(a - b) / scale <= 1e-6;
}

/**
 * Deterministically parses YAML, JSON, TOML, and Python config/argparse defaults from fetched
 * repository files, preserving exact `filePath` and 1-based `lineNumber`.
 */
export function extractConfigHyperparamsDeterministic(
  files: readonly CodeBridgeRepoFile[],
): DeterministicConfigParam[] {
  const results: DeterministicConfigParam[] = [];
  const seenKeyPerFile = new Set<string>();

  // Prioritize config files first so YAML/JSON defaults win over incidental code assignments
  const ordered = [...files].sort((a, b) => {
    const aCfg = a.language === "yaml" || a.language === "json" || a.language === "ini" ? 0 : 1;
    const bCfg = b.language === "yaml" || b.language === "json" || b.language === "ini" ? 0 : 1;
    return aCfg - bCfg;
  });

  for (const file of ordered) {
    if (file.language === "markdown" || file.language === "plaintext") continue;
    const lines = file.content.split("\n");

    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i] ?? "";
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#") || trimmed.startsWith("//")) continue;

      let key: string | undefined;
      let val: string | undefined;

      // Pattern A: YAML / JSON `key: value` or `"key": value`
      const yamlJsonMatch = trimmed.match(
        /^["']?([A-Za-z_][A-Za-z0-9_-]{1,40})["']?\s*:\s*["']?([A-Za-z0-9_.+-]+)["']?\s*,?(?:\s+#.*)?$/,
      );
      if (yamlJsonMatch?.[1] && yamlJsonMatch[2]) {
        key = yamlJsonMatch[1];
        val = yamlJsonMatch[2];
      }

      // Pattern B: Python `key = value` or `key: float = value`
      if (!key) {
        const pyAssignMatch = trimmed.match(
          /^(?:self\.)?([A-Za-z_][A-Za-z0-9_]{1,40})(?:\s*:\s*[A-Za-z0-9_[\], |]+)?\s*=\s*["']?([A-Za-z0-9_.+-]+)["']?\s*(?:#.*)?$/,
        );
        if (pyAssignMatch?.[1] && pyAssignMatch[2]) {
          key = pyAssignMatch[1];
          val = pyAssignMatch[2];
        }
      }

      // Pattern C: Python argparse `add_argument("--lr", ..., default=3e-4)`
      if (!key && /add_argument\s*\(/.test(trimmed)) {
        const argNameMatch = trimmed.match(/--([A-Za-z0-9_-]{2,40})/);
        const defaultMatch = trimmed.match(/default\s*=\s*["']?([A-Za-z0-9_.+-]+)["']?/);
        if (argNameMatch?.[1] && defaultMatch?.[1]) {
          key = argNameMatch[1].replace(/-/g, "_");
          val = defaultMatch[1];
        }
      }

      // Pattern D: Inline Python constructor kwargs, e.g. `AdamW(params, lr=3e-4, weight_decay=0.05)`
      const inlinePairs: Array<{ k: string; v: string }> = [];
      if (key && val) {
        inlinePairs.push({ k: key, v: val });
      } else if (trimmed.includes("(") && trimmed.includes("=")) {
        const kwRegex = /\b([A-Za-z_][A-Za-z0-9_]{1,36})\s*=\s*["']?([A-Za-z0-9_.+-]+)["']?/g;
        let kwm: RegExpExecArray | null;
        while ((kwm = kwRegex.exec(trimmed)) !== null) {
          if (kwm[1] && kwm[2]) {
            inlinePairs.push({ k: kwm[1], v: kwm[2] });
          }
        }
      }

      if (inlinePairs.length === 0) continue;

      for (const pair of inlinePairs) {
        const lowerVal = pair.v.toLowerCase();
        if (["none", "null", "true", "false", "auto"].includes(lowerVal)) continue;

        for (const spec of HYPERPARAM_SPECS) {
          if (!spec.codeKeys.test(pair.k)) continue;
          const dedup = `${file.path}:${spec.canonicalKey}`;
          if (seenKeyPerFile.has(dedup)) break;

          if (spec.kind === "number") {
            const num = parseScientificNumber(pair.v);
            if (num === undefined || num <= 0) break;
            seenKeyPerFile.add(dedup);
            results.push({
              canonicalKey: spec.canonicalKey,
              displayName: spec.displayName,
              category: spec.category,
              rawValue: pair.v,
              numericValue: num,
              filePath: file.path,
              lineNumber: i + 1,
            });
          } else {
            if (!/^(?:adamw|adam|sgd|rmsprop|adafactor|lion|lamb|lars)$/i.test(pair.v)) break;
            seenKeyPerFile.add(dedup);
            results.push({
              canonicalKey: spec.canonicalKey,
              displayName: spec.displayName,
              category: spec.category,
              rawValue: pair.v,
              filePath: file.path,
              lineNumber: i + 1,
            });
          }
          break;
        }
      }
    }
  }

  return results;
}

/**
 * Deterministically audits extracted repository hyperparameters against paper pages, flagging
 * exact `match`, `discrepancy` (e.g., paper states `lr = 1e-4`, `configs/default.yaml#L14` sets
 * `3e-4`), and `undocumented` code settings.
 */
export function auditHyperparamsDeterministic(input: {
  files: readonly CodeBridgeRepoFile[];
  pages: readonly CodeBridgePageTextInput[];
  repo: { host: CodeBridgeRepoHost; canonicalId: string; branch: string };
}): CodeBridgeHyperparamItem[] {
  const codeParams = extractConfigHyperparamsDeterministic(input.files);
  if (codeParams.length === 0) return [];

  // Keep highest-priority entry per canonical hyperparameter key
  const primaryByCanonical = new Map<string, DeterministicConfigParam>();
  for (const cp of codeParams) {
    if (!primaryByCanonical.has(cp.canonicalKey)) {
      primaryByCanonical.set(cp.canonicalKey, cp);
    }
  }

  const items: CodeBridgeHyperparamItem[] = [];

  for (const [canonicalKey, cp] of primaryByCanonical.entries()) {
    const spec = HYPERPARAM_SPECS.find((s) => s.canonicalKey === canonicalKey);
    if (!spec) continue;

    // Scan paper pages for reported values of this hyperparameter
    let foundMatch: {
      rawValue: string;
      numericValue?: number;
      pageNumber: number;
      quoteSnippet: string;
    } | null = null;

    let anyPaperMention = false;

    for (const page of input.pages) {
      const text = page.text ?? "";
      for (const re of spec.paperPatterns) {
        const m = re.exec(text);
        if (m && m[1]) {
          anyPaperMention = true;
          const rawVal = m[1].trim();
          const start = Math.max(0, m.index - 24);
          const end = Math.min(text.length, m.index + m[0].length + 40);
          const snippet = text.slice(start, end).replace(/\s+/g, " ").trim();
          const numVal = spec.kind === "number" ? parseScientificNumber(rawVal) : undefined;
          // Prefer exact match if multiple values appear across ablations; otherwise record first
          if (!foundMatch) {
            foundMatch = {
              rawValue: rawVal,
              numericValue: numVal,
              pageNumber: page.pageNumber,
              quoteSnippet: snippet,
            };
          } else if (
            spec.kind === "number" &&
            cp.numericValue !== undefined &&
            numVal !== undefined &&
            numbersRoughlyEqual(numVal, cp.numericValue)
          ) {
            foundMatch = {
              rawValue: rawVal,
              numericValue: numVal,
              pageNumber: page.pageNumber,
              quoteSnippet: snippet,
            };
          } else if (
            spec.kind === "string" &&
            rawVal.toLowerCase() === cp.rawValue.toLowerCase()
          ) {
            foundMatch = {
              rawValue: rawVal,
              pageNumber: page.pageNumber,
              quoteSnippet: snippet,
            };
          }
        }
      }
    }

    const fileUrl = buildRepoFileLineUrl(input.repo, cp.filePath, cp.lineNumber);

    if (foundMatch) {
      let matches: boolean;
      if (
        spec.kind === "number" &&
        cp.numericValue !== undefined &&
        foundMatch.numericValue !== undefined
      ) {
        matches = numbersRoughlyEqual(cp.numericValue, foundMatch.numericValue);
      } else if (spec.kind === "string") {
        matches = foundMatch.rawValue.toLowerCase() === cp.rawValue.toLowerCase();
      } else {
        matches = foundMatch.rawValue.trim().toLowerCase() === cp.rawValue.trim().toLowerCase();
      }

      items.push({
        id: `hp-det-${canonicalKey}`,
        name: spec.displayName,
        category: spec.category,
        status: matches ? "match" : "discrepancy",
        paperValue: foundMatch.rawValue,
        codeValue: cp.rawValue,
        filePath: cp.filePath,
        startLine: cp.lineNumber,
        endLine: cp.lineNumber,
        fileUrl,
        codeVerified: true,
        explanation: matches
          ? `Paper reports ${spec.displayName} = ${foundMatch.rawValue} (p. ${foundMatch.pageNumber}), matching ${cp.filePath}#L${cp.lineNumber} (${cp.rawValue}).`
          : `Paper states ${spec.displayName} = ${foundMatch.rawValue} (p. ${foundMatch.pageNumber}), whereas ${cp.filePath}#L${cp.lineNumber} sets ${cp.rawValue}.`,
        detectionSource: "deterministic",
        pageNumber: foundMatch.pageNumber,
        quoteSnippet: foundMatch.quoteSnippet,
        verified: true,
      });
    } else if (!anyPaperMention && spec.flagIfUndocumented) {
      // Only flag undocumented if the term itself isn't even mentioned casually in the paper
      const casualTerm = new RegExp(
        spec.displayName.replace(/\s+/g, "[\\s-]+"),
        "i",
      );
      const mentionedAnywhere = input.pages.some((p) => casualTerm.test(p.text ?? ""));
      if (!mentionedAnywhere) {
        items.push({
          id: `hp-det-${canonicalKey}`,
          name: spec.displayName,
          category: spec.category,
          status: "undocumented",
          paperValue: undefined,
          codeValue: cp.rawValue,
          filePath: cp.filePath,
          startLine: cp.lineNumber,
          endLine: cp.lineNumber,
          fileUrl,
          codeVerified: true,
          explanation: `${cp.filePath}#L${cp.lineNumber} sets ${spec.displayName} = ${cp.rawValue}, which is not documented in the extracted paper text.`,
          detectionSource: "deterministic",
          verified: false,
        });
      }
    }
  }

  return items;
}

// ── 4. Paper Excerpt Selection & Grounded Prompt Builder ─────────────────────

/**
 * Selects the most method-, equation-, algorithm-, and hyperparameter-dense pages from a paper
 * within a safe character budget so the LLM can map equations and audit configs accurately.
 */
export function extractPaperCodeBridgeContext(
  pages: readonly CodeBridgePageTextInput[],
  options?: { maxChars?: number; focusHint?: string },
): string {
  const maxChars = options?.maxChars ?? 30_000;
  if (pages.length === 0) return "";

  const focusWords = (options?.focusHint ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 3);

  const scored = pages.map((p, idx) => {
    const txt = p.text ?? "";
    let score = 0;
    if (idx === 0) score += 25; // Title/Abstract/Intro
    if (/\b(?:algorithm\s*\d+|eq\.?\s*\(?\d+\)?|equation\s*\d+|loss|objective|theorem)\b/i.test(txt)) {
      score += 32;
    }
    if (
      /\b(?:hyperparameter|learning\s+rate|batch\s+size|weight\s+decay|optimizer|adamw|dropout|warmup|implementation\s+details|experimental\s+setup|training\s+details|architecture)\b/i.test(
        txt,
      )
    ) {
      score += 36;
    }
    if (/\b(?:table\s*\d+|github\.com|huggingface\.co)\b/i.test(txt)) {
      score += 14;
    }
    for (const fw of focusWords) {
      if (txt.toLowerCase().includes(fw)) score += 20;
    }
    if (/\b(?:references|bibliography)\b/i.test(txt.slice(0, 120))) {
      score -= 25;
    }
    return { page: p, score };
  });

  scored.sort((a, b) => b.score - a.score || a.page.pageNumber - b.page.pageNumber);

  const picked: CodeBridgePageTextInput[] = [];
  let used = 0;
  for (const item of scored) {
    const header = `[Page ${item.page.pageNumber}]\n`;
    const body = (item.page.text ?? "").trim();
    if (!body) continue;
    const room = maxChars - used - header.length - 4;
    if (room < 400) break;
    const sliced = body.length > room ? body.slice(0, room) : body;
    picked.push({ pageNumber: item.page.pageNumber, text: sliced });
    used += header.length + sliced.length + 4;
  }

  picked.sort((a, b) => a.pageNumber - b.pageNumber);
  return picked.map((p) => `[Page ${p.pageNumber}]\n${p.text}`).join("\n\n");
}

function formatLineNumberedFile(file: CodeBridgeRepoFile, maxChars = 7_500): string {
  const lines = file.content.split("\n");
  const out: string[] = [];
  let chars = 0;
  for (let i = 0; i < lines.length; i += 1) {
    const formatted = `${i + 1} | ${lines[i] ?? ""}`;
    if (chars + formatted.length + 1 > maxChars) {
      out.push(`... (truncated at line ${i + 1} of ${file.lineCount})`);
      break;
    }
    out.push(formatted);
    chars += formatted.length + 1;
  }
  return `### FILE: ${file.path} (${file.language}, ${file.lineCount} lines)\n${out.join("\n")}`;
}

export function buildCodeBridgeMessages(input: {
  paperTitle: string;
  authorsYear?: string;
  paperContext: string;
  repo: {
    host: CodeBridgeRepoHost;
    canonicalId: string;
    url: string;
    branch: string;
    description?: string;
    stars?: number;
    license?: string;
    localOnly?: boolean;
  };
  treePaths: readonly string[];
  files: readonly CodeBridgeRepoFile[];
  deterministicHyperparams: readonly CodeBridgeHyperparamItem[];
  issues: readonly CodeBridgeIssueHint[];
  focusHint?: string;
  languageInstruction?: string;
}): LlmChatMessage[] {
  const systemPrompt = [
    "You are Prism Code Bridge, a rigorous scientific Paper-to-Code Auditor and Research Engineer.",
    "Given excerpts from a research paper (annotated with `[Page N]`) and line-numbered source/config files from its official code repository, you MUST produce a single STRICT JSON object (no surrounding markdown prose) mapping the paper's key equations, algorithms, and architectural modules to exact repository file paths and line numbers, auditing Paper vs. Code hyperparameter/implementation discrepancies, and summarizing reproducibility readiness.",
    "",
    "STRICT GROUNDING RULES:",
    "1. NEVER fabricate file paths, line numbers, or code lines. Every `filePath`, `startLine`, and `endLine` MUST come from the provided line-numbered repository files.",
    "2. Every `pageNumber` and `quoteSnippet` MUST be a short verbatim excerpt copied directly from the provided `[Page N]` paper text.",
    "3. Highlight subtle implementation details omitted from the paper (e.g., epsilon values, normalization placement, gradient clipping, weight decay, EMA, custom initialization) under `implementationNotes` and `undocumented` hyperparam entries.",
    "4. Flag concrete Paper vs. Code mismatches with `status: \"discrepancy\"`.",
    input.languageInstruction ?? "",
    "",
    "REQUIRED JSON SCHEMA:",
    "{",
    '  "title": "Concise title, e.g. Paper <-> Code Bridge: <Method>",',
    '  "summary": "2-4 sentence executive synthesis of code alignment, key discrepancies, and reproducibility.",',
    '  "mappings": [',
    "    {",
    '      "paperRef": "Eq. (5) | Algorithm 1 | Section 3.2",',
    '      "title": "Short module/equation name",',
    '      "symbolOrFormula": "Optional short LaTeX expression (without surrounding $)",',
    '      "filePath": "exact/path/from/fetched/files.py",',
    '      "startLine": 42,',
    '      "endLine": 68,',
    '      "explanation": "How the code implements the paper formula/algorithm.",',
    '      "implementationNotes": "Optional subtle code detail omitted or nuanced vs. the paper.",',
    '      "pageNumber": 4,',
    '      "quoteSnippet": "Short verbatim quote from [Page 4]"',
    "    }",
    "  ],",
    '  "hyperparams": [',
    "    {",
    '      "name": "Learning Rate",',
    '      "category": "Optimizer | Training | Architecture | Regularization | Schedule | Data",',
    '      "status": "match | discrepancy | undocumented",',
    '      "paperValue": "1e-4 (omit or null if undocumented)",',
    '      "codeValue": "3e-4",',
    '      "filePath": "configs/default.yaml",',
    '      "startLine": 14,',
    '      "endLine": 14,',
    '      "explanation": "Concise comparison.",',
    '      "pageNumber": 6,',
    '      "quoteSnippet": "Verbatim quote from [Page 6]"',
    "    }",
    "  ],",
    '  "reproducibility": {',
    '    "verdict": "ready | partial | incomplete",',
    '    "summary": "1-2 sentence reproducibility assessment.",',
    '    "dependencies": ["torch>=2.0", "transformers"],',
    '    "hardwareNotes": "Estimated GPU/VRAM or compute requirements inferred from scripts/configs.",',
    '    "missingArtifacts": ["Pretrained checkpoints not hosted", "..."],',
    '    "entryCommands": ["python train.py --config configs/default.yaml"]',
    "  }",
    "}",
  ]
    .filter(Boolean)
    .join("\n");

  const treePreview =
    input.treePaths.length > 0
      ? input.treePaths.slice(0, 120).join("\n") +
        (input.treePaths.length > 120 ? `\n... (+${input.treePaths.length - 120} more files)` : "")
      : "(local snippet only)";

  // Allocate ~44,000 chars total across fetched files
  const maxFilesBudget = 44_000;
  const perFileBudget = Math.max(2_400, Math.floor(maxFilesBudget / Math.max(1, input.files.length)));
  const filesBlock = input.files.map((f) => formatLineNumberedFile(f, perFileBudget)).join("\n\n");

  const detBlock =
    input.deterministicHyperparams.length > 0
      ? input.deterministicHyperparams
          .map(
            (h) =>
              `- [${h.status.toUpperCase()}] ${h.name}: paper=${h.paperValue ?? "(not found)"} | code=${h.codeValue ?? "?"} (${h.filePath ?? "?"}#L${h.startLine ?? "?"})`,
          )
          .join("\n")
      : "(none auto-extracted)";

  const issuesBlock =
    input.issues.length > 0
      ? input.issues
          .slice(0, 8)
          .map((iss) => `- #${iss.number} (${iss.state}): ${iss.title}`)
          .join("\n")
      : "(none fetched)";

  const userPrompt = [
    `PAPER: ${input.paperTitle}${input.authorsYear ? ` (${input.authorsYear})` : ""}`,
    `REPOSITORY: ${input.repo.canonicalId} (${input.repo.url}, branch: ${input.repo.branch})${
      input.repo.description ? ` — ${input.repo.description}` : ""
    }`,
    input.focusHint ? `USER FOCUS: ${input.focusHint}` : "",
    "",
    "=== DETERMINISTIC HYPERPARAMETER PRE-AUDIT ===",
    detBlock,
    "",
    "=== OPEN REPOSITORY ISSUES (REPRODUCTION SIGNALS) ===",
    issuesBlock,
    "",
    "=== REPOSITORY FILE TREE (TOP PATHS) ===",
    treePreview,
    "",
    "=== PAPER EXCERPTS (PAGE-NUMBERED) ===",
    input.paperContext || "(No PDF text extracted)",
    "",
    "=== FETCHED REPOSITORY FILES (LINE-NUMBERED) ===",
    filesBlock || "(No repository files fetched)",
    "",
    "Return ONLY the strict JSON object matching the schema above.",
  ]
    .filter(Boolean)
    .join("\n");

  return [
    { role: "system", parts: [{ type: "text", text: systemPrompt }] },
    { role: "user", parts: [{ type: "text", text: userPrompt }] },
  ];
}

// ── 5. Grounding, Line-Range Verification & Report Assembly ──────────────────

function normalizeFilePathLookup(path: string): string {
  return path.trim().replace(/^\.?\//, "").replace(/\\/g, "/");
}

function resolveFetchedFile(
  rawPath: string,
  filesByExact: Map<string, CodeBridgeRepoFile>,
  files: readonly CodeBridgeRepoFile[],
): CodeBridgeRepoFile | undefined {
  const cleaned = normalizeFilePathLookup(rawPath);
  if (!cleaned) return undefined;
  const exact = filesByExact.get(cleaned) ?? filesByExact.get(cleaned.toLowerCase());
  if (exact) return exact;
  // Basename fallback if unambiguous
  const base = cleaned.split("/").pop()?.toLowerCase();
  if (!base) return undefined;
  const matches = files.filter((f) => f.path.toLowerCase().endsWith(`/${base}`) || f.path.toLowerCase() === base);
  return matches.length === 1 ? matches[0] : undefined;
}

function sliceVerifiedCodeSnippet(
  file: CodeBridgeRepoFile,
  startLine?: number,
  endLine?: number,
  maxLines = 36,
): { startLine: number; endLine: number; snippet: string } {
  const lines = file.content.split("\n");
  const totalAvailable = lines.length;
  const safeStart = Math.max(1, Math.min(totalAvailable, startLine ?? 1));
  const rawEnd = endLine && endLine >= safeStart ? endLine : Math.min(totalAvailable, safeStart + 14);
  const safeEnd = Math.max(safeStart, Math.min(totalAvailable, safeStart + maxLines - 1, rawEnd));
  const snippet = lines.slice(safeStart - 1, safeEnd).join("\n");
  return { startLine: safeStart, endLine: safeEnd, snippet };
}

function normalizeHyperparamStatus(raw: unknown): CodeBridgeHyperparamStatus {
  const s = typeof raw === "string" ? raw.trim().toLowerCase() : "";
  if (s === "discrepancy" || s === "mismatch" || s === "conflict" || s === "differs") {
    return "discrepancy";
  }
  if (s === "undocumented" || s === "omitted" || s === "code_only" || s === "unreported") {
    return "undocumented";
  }
  return "match";
}

function normalizeReproVerdict(raw: unknown): CodeBridgeReproReadiness["verdict"] {
  const s = typeof raw === "string" ? raw.trim().toLowerCase() : "";
  if (s === "ready" || s === "high" || s === "complete") return "ready";
  if (s === "incomplete" || s === "low" || s === "blocked") return "incomplete";
  return "partial";
}

function groundPageQuote(params: {
  pageNumber?: number;
  quoteSnippet?: string;
  pages: readonly CodeBridgePageTextInput[];
  itemKey?: string;
  attachmentKey?: string;
  paperTitle: string;
  authorsYear?: string;
}): {
  pageNumber?: number;
  quoteSnippet?: string;
  verified: boolean;
  citation?: CitationAnchor;
} {
  const { pageNumber, quoteSnippet, pages, itemKey, attachmentKey, paperTitle, authorsYear } = params;
  if (pages.length === 0) {
    return { pageNumber, quoteSnippet, verified: false };
  }

  let matchedPage = pageNumber;
  let verifiedQuote = quoteSnippet;
  let verified = false;

  if (quoteSnippet && quoteSnippet.trim().length >= 8) {
    // Check declared page first if present, then search all pages
    const preferredPages =
      pageNumber && pages.some((p) => p.pageNumber === pageNumber)
        ? pages.filter((p) => p.pageNumber === pageNumber)
        : [];
    const found =
      (preferredPages.length > 0 ? findBestPageMatchInBundle(preferredPages, quoteSnippet) : null) ??
      findBestPageMatchInBundle(pages, quoteSnippet);
    if (found) {
      matchedPage = found.pageNumber;
      verifiedQuote = found.quoteSnippet || quoteSnippet;
      verified = true;
    }
  }

  if (!verified && pageNumber && pages.some((p) => p.pageNumber === pageNumber)) {
    matchedPage = pageNumber;
  }

  const citation: CitationAnchor | undefined =
    matchedPage && itemKey
      ? {
          id: `p${matchedPage}`,
          itemKey,
          attachmentKey,
          paperTitle,
          authorYear: authorsYear,
          pageNumber: matchedPage,
          pageIndex: Math.max(0, matchedPage - 1),
          quoteSnippet: verifiedQuote ?? "",
        }
      : undefined;

  return {
    pageNumber: matchedPage,
    quoteSnippet: verifiedQuote,
    verified,
    citation,
  };
}

function normalizeParamKey(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "")
    .replace(/^num/, "")
    .replace(/rate$/, "rate");
}

/**
 * Parses the LLM's Code Bridge JSON output, verifies every mapped filePath + line range against
 * actual fetched repository files, reconciles deterministic hyperparameter discrepancies so none
 * are ever dropped, grounds all `[p. N]` PDF citations, and builds the complete `CodeBridgeReport`.
 */
export function parseAndGroundCodeBridgeResponse(
  rawText: string,
  options: {
    pages: readonly CodeBridgePageTextInput[];
    itemKey?: string;
    attachmentKey?: string;
    libraryID?: number;
    paperTitle: string;
    authorsYear?: string;
    repo: CodeBridgeReport["repo"];
    alternateCandidates?: DetectedCodeRepo[];
    files: readonly CodeBridgeRepoFile[];
    deterministicHyperparams: readonly CodeBridgeHyperparamItem[];
    issues: readonly CodeBridgeIssueHint[];
    privacyLocalOnly?: boolean;
    model?: string;
  },
): { report: CodeBridgeReport; citations: CitationAnchor[]; markdownSummary: string } | null {
  const parsed = parseResilientJsonObject(rawText);
  if (!parsed && options.deterministicHyperparams.length === 0) {
    return null;
  }

  const obj = parsed ?? {};
  const filesByExact = new Map<string, CodeBridgeRepoFile>();
  for (const f of options.files) {
    filesByExact.set(normalizeFilePathLookup(f.path), f);
    filesByExact.set(normalizeFilePathLookup(f.path).toLowerCase(), f);
  }

  const citations: CitationAnchor[] = [];
  const seenCitKeys = new Set<string>();
  let citCounter = 1;

  const registerCitation = (g: ReturnType<typeof groundPageQuote>): CitationAnchor | undefined => {
    if (!g.citation) return undefined;
    const cKey = `${g.citation.itemKey}:${g.citation.pageNumber}:${(g.citation.quoteSnippet ?? "").slice(0, 48)}`;
    const existing = citations.find(
      (c) => `${c.itemKey}:${c.pageNumber}:${(c.quoteSnippet ?? "").slice(0, 48)}` === cKey,
    );
    if (existing) return existing;
    if (!seenCitKeys.has(cKey)) {
      seenCitKeys.add(cKey);
      const next: CitationAnchor = { ...g.citation, id: String(citCounter) };
      citCounter += 1;
      citations.push(next);
      return next;
    }
    return undefined;
  };

  // 1. Parse & ground Equation/Algorithm <-> Code mappings
  const rawMappings = Array.isArray(obj.mappings) ? obj.mappings : [];
  const mappings: CodeBridgeEquationMapping[] = [];

  for (let i = 0; i < rawMappings.length && mappings.length < 18; i += 1) {
    const raw = rawMappings[i];
    if (!raw || typeof raw !== "object") continue;
    const m = raw as Record<string, unknown>;
    const paperRef = cleanShortString(m.paperRef, 80) || `Section ${i + 1}`;
    const title = cleanShortString(m.title, 180) || paperRef;
    const rawFilePath = cleanShortString(m.filePath, 240);
    const explanation = cleanShortString(m.explanation, 900);
    if (!rawFilePath && !explanation) continue;

    const matchedFile = resolveFetchedFile(rawFilePath, filesByExact, options.files);
    const reqStart = finitePositiveInt(m.startLine);
    const reqEnd = finitePositiveInt(m.endLine);

    let filePath = rawFilePath || "unknown";
    let startLine = reqStart;
    let endLine = reqEnd;
    let codeSnippet = cleanMultilineString(m.codeSnippet, 2200);
    let codeVerified = false;
    let fileUrl: string | undefined;

    if (matchedFile) {
      filePath = matchedFile.path;
      const sliced = sliceVerifiedCodeSnippet(matchedFile, reqStart, reqEnd);
      startLine = sliced.startLine;
      endLine = sliced.endLine;
      codeSnippet = sliced.snippet;
      codeVerified = true;
      if (!options.repo.localOnly) {
        fileUrl = buildRepoFileLineUrl(options.repo, matchedFile.path, startLine, endLine);
      }
    } else if (rawFilePath && !options.repo.localOnly) {
      fileUrl = buildRepoFileLineUrl(options.repo, rawFilePath, startLine, endLine);
    }

    const g = groundPageQuote({
      pageNumber: finitePositiveInt(m.pageNumber),
      quoteSnippet: cleanShortString(m.quoteSnippet, 280) || undefined,
      pages: options.pages,
      itemKey: options.itemKey,
      attachmentKey: options.attachmentKey,
      paperTitle: options.paperTitle,
      authorsYear: options.authorsYear,
    });
    const cit = registerCitation(g);

    mappings.push({
      id: `map-${i + 1}-${createUuid().slice(0, 6)}`,
      paperRef,
      title,
      symbolOrFormula: cleanShortString(m.symbolOrFormula, 320) || undefined,
      filePath,
      startLine,
      endLine,
      fileUrl,
      codeSnippet,
      codeVerified,
      explanation: explanation || `Maps ${paperRef} to ${filePath}.`,
      implementationNotes: cleanShortString(m.implementationNotes, 600) || undefined,
      pageNumber: g.pageNumber,
      quoteSnippet: g.quoteSnippet,
      verified: g.verified,
      citation: cit,
    });
  }

  // 2. Parse & reconcile Hyperparameter Audit (deterministic findings ALWAYS preserved)
  const rawHyperparams = Array.isArray(obj.hyperparams) ? obj.hyperparams : [];
  const mergedHyperparams: CodeBridgeHyperparamItem[] = [];
  const detMap = new Map<string, CodeBridgeHyperparamItem>();

  for (const dh of options.deterministicHyperparams) {
    const g = groundPageQuote({
      pageNumber: dh.pageNumber,
      quoteSnippet: dh.quoteSnippet,
      pages: options.pages,
      itemKey: options.itemKey,
      attachmentKey: options.attachmentKey,
      paperTitle: options.paperTitle,
      authorsYear: options.authorsYear,
    });
    const cit = registerCitation(g);
    const hydrated: CodeBridgeHyperparamItem = {
      ...dh,
      pageNumber: g.pageNumber ?? dh.pageNumber,
      quoteSnippet: g.quoteSnippet ?? dh.quoteSnippet,
      verified: g.verified || dh.verified,
      citation: cit,
    };
    mergedHyperparams.push(hydrated);
    detMap.set(normalizeParamKey(hydrated.name), hydrated);
  }

  for (let i = 0; i < rawHyperparams.length && mergedHyperparams.length < 32; i += 1) {
    const raw = rawHyperparams[i];
    if (!raw || typeof raw !== "object") continue;
    const h = raw as Record<string, unknown>;
    const name = cleanShortString(h.name, 100);
    const explanation = cleanShortString(h.explanation, 700);
    if (!name) continue;

    const normKey = normalizeParamKey(name);
    const existingDet = detMap.get(normKey);
    const rawPath = cleanShortString(h.filePath, 240);
    const matchedFile = resolveFetchedFile(rawPath, filesByExact, options.files);
    const startLine = finitePositiveInt(h.startLine);
    const endLine = finitePositiveInt(h.endLine) ?? startLine;

    const g = groundPageQuote({
      pageNumber: finitePositiveInt(h.pageNumber),
      quoteSnippet: cleanShortString(h.quoteSnippet, 260) || undefined,
      pages: options.pages,
      itemKey: options.itemKey,
      attachmentKey: options.attachmentKey,
      paperTitle: options.paperTitle,
      authorsYear: options.authorsYear,
    });
    const cit = registerCitation(g);

    if (existingDet) {
      // Upgrade source to "both" and enrich missing explanation/citation without losing deterministic verdict
      existingDet.detectionSource = "both";
      if (!existingDet.pageNumber && g.pageNumber) {
        existingDet.pageNumber = g.pageNumber;
        existingDet.quoteSnippet = g.quoteSnippet;
        existingDet.verified = g.verified;
        existingDet.citation = cit;
      }
      if (explanation.length > existingDet.explanation.length) {
        existingDet.explanation = explanation;
      }
      continue;
    }

    const filePath = matchedFile?.path ?? (rawPath || undefined);
    const fileUrl =
      filePath && !options.repo.localOnly
        ? buildRepoFileLineUrl(options.repo, filePath, startLine, endLine)
        : undefined;

    mergedHyperparams.push({
      id: `hp-llm-${i + 1}-${createUuid().slice(0, 6)}`,
      name,
      category: cleanShortString(h.category, 60) || "Training",
      status: normalizeHyperparamStatus(h.status),
      paperValue: cleanShortString(h.paperValue, 140) || undefined,
      codeValue: cleanShortString(h.codeValue, 140) || undefined,
      filePath,
      startLine,
      endLine,
      fileUrl,
      codeVerified: Boolean(matchedFile),
      explanation: explanation || `${name}: paper=${cleanShortString(h.paperValue, 60) || "N/A"} vs code=${cleanShortString(h.codeValue, 60) || "N/A"}.`,
      detectionSource: "llm",
      pageNumber: g.pageNumber,
      quoteSnippet: g.quoteSnippet,
      verified: g.verified,
      citation: cit,
    });
  }

  // Sort discrepancies first, then undocumented, then matches
  const statusRank: Record<CodeBridgeHyperparamStatus, number> = {
    discrepancy: 0,
    undocumented: 1,
    match: 2,
  };
  mergedHyperparams.sort((a, b) => statusRank[a.status] - statusRank[b.status]);

  const matchCount = mergedHyperparams.filter((h) => h.status === "match").length;
  const discrepancyCount = mergedHyperparams.filter((h) => h.status === "discrepancy").length;
  const undocumentedCount = mergedHyperparams.filter((h) => h.status === "undocumented").length;

  // 3. Parse Reproducibility Readiness Summary
  const rawRepro =
    obj.reproducibility && typeof obj.reproducibility === "object"
      ? (obj.reproducibility as Record<string, unknown>)
      : {};
  const toStringList = (val: unknown, maxItems: number, maxLen: number): string[] => {
    if (!Array.isArray(val)) return [];
    return val
      .map((x) => cleanShortString(x, maxLen))
      .filter(Boolean)
      .slice(0, maxItems);
  };

  const reproducibility: CodeBridgeReproReadiness = {
    verdict: normalizeReproVerdict(rawRepro.verdict),
    summary:
      cleanShortString(rawRepro.summary, 600) ||
      `Indexed ${options.files.length} key repository files across ${options.repo.totalTreeFiles} total paths.`,
    dependencies: toStringList(rawRepro.dependencies, 20, 80),
    hardwareNotes: cleanShortString(rawRepro.hardwareNotes, 320) || undefined,
    missingArtifacts: toStringList(rawRepro.missingArtifacts, 12, 180),
    entryCommands: toStringList(rawRepro.entryCommands, 8, 220),
    issues: options.issues.slice(0, 8),
  };

  const now = Date.now();
  const title =
    cleanShortString(obj.title, 200) || `Code Bridge: ${options.repo.canonicalId}`;
  const autoSummary =
    discrepancyCount > 0
      ? `Mapped ${mappings.length} paper equations/modules to ${options.repo.canonicalId} and audited ${mergedHyperparams.length} hyperparameters: ${discrepancyCount} discrepancies, ${undocumentedCount} undocumented in paper, and ${matchCount} verified matches.`
      : `Mapped ${mappings.length} paper equations/modules to ${options.repo.canonicalId} and audited ${mergedHyperparams.length} hyperparameters (${matchCount} matches, ${undocumentedCount} undocumented code settings).`;
  const summary = cleanShortString(obj.summary, 1100) || autoSummary;

  const report: CodeBridgeReport = {
    id: `cbridge-${createUuid().slice(0, 10)}`,
    itemKey: options.itemKey,
    attachmentKey: options.attachmentKey,
    libraryID: options.libraryID,
    paperTitle: options.paperTitle,
    authorsYear: options.authorsYear,
    title,
    summary,
    repo: options.repo,
    alternateCandidates: options.alternateCandidates?.slice(0, 4),
    mappings,
    hyperparams: mergedHyperparams,
    matchCount,
    discrepancyCount,
    undocumentedCount,
    reproducibility,
    files: options.files.slice(0, 14).map((f) => ({
      ...f,
      content: f.content.slice(0, 6_000),
      truncated: f.truncated || f.content.length > 6_000,
    })),
    privacyLocalOnly: options.privacyLocalOnly,
    model: options.model,
    createdAt: now,
    updatedAt: now,
  };

  const markdownSummary = exportCodeBridgeToMarkdown(report);
  return { report, citations, markdownSummary };
}

// ── 6. Persistence Sanitizer, Markdown Export & Follow-Up Builders ───────────

export function sanitizeCodeBridgeReport(raw: unknown): CodeBridgeReport | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const o = raw as Record<string, unknown>;
  if (typeof o.id !== "string" || !o.repo || typeof o.repo !== "object") return undefined;
  const r = o.repo as Record<string, unknown>;
  const host: CodeBridgeRepoHost = normalizeCodeBridgeHost(r.host);
  const canonicalId = cleanShortString(r.canonicalId, 160);
  if (!canonicalId) return undefined;

  const rawMappings = Array.isArray(o.mappings) ? o.mappings : [];
  const mappings: CodeBridgeEquationMapping[] = [];
  for (const item of rawMappings.slice(0, 20)) {
    if (!item || typeof item !== "object") continue;
    const m = item as Record<string, unknown>;
    mappings.push({
      id: cleanShortString(m.id, 64) || `map-${mappings.length + 1}`,
      paperRef: cleanShortString(m.paperRef, 80) || "Section",
      title: cleanShortString(m.title, 180) || "Mapping",
      symbolOrFormula: cleanShortString(m.symbolOrFormula, 320) || undefined,
      filePath: cleanShortString(m.filePath, 240) || "unknown",
      startLine: finitePositiveInt(m.startLine),
      endLine: finitePositiveInt(m.endLine),
      fileUrl: cleanShortString(m.fileUrl, 400) || undefined,
      codeSnippet: cleanMultilineString(m.codeSnippet, 2200),
      codeVerified: Boolean(m.codeVerified),
      explanation: cleanShortString(m.explanation, 900),
      implementationNotes: cleanShortString(m.implementationNotes, 600) || undefined,
      pageNumber: finitePositiveInt(m.pageNumber),
      quoteSnippet: cleanShortString(m.quoteSnippet, 280) || undefined,
      verified: Boolean(m.verified),
      citation:
        m.citation && typeof m.citation === "object"
          ? (m.citation as CitationAnchor)
          : undefined,
    });
  }

  const rawHps = Array.isArray(o.hyperparams) ? o.hyperparams : [];
  const hyperparams: CodeBridgeHyperparamItem[] = [];
  for (const item of rawHps.slice(0, 36)) {
    if (!item || typeof item !== "object") continue;
    const h = item as Record<string, unknown>;
    const name = cleanShortString(h.name, 100);
    if (!name) continue;
    const detSrc = h.detectionSource;
    hyperparams.push({
      id: cleanShortString(h.id, 64) || `hp-${hyperparams.length + 1}`,
      name,
      category: cleanShortString(h.category, 60) || undefined,
      status: normalizeHyperparamStatus(h.status),
      paperValue: cleanShortString(h.paperValue, 140) || undefined,
      codeValue: cleanShortString(h.codeValue, 140) || undefined,
      filePath: cleanShortString(h.filePath, 240) || undefined,
      startLine: finitePositiveInt(h.startLine),
      endLine: finitePositiveInt(h.endLine),
      fileUrl: cleanShortString(h.fileUrl, 400) || undefined,
      codeVerified: Boolean(h.codeVerified),
      explanation: cleanShortString(h.explanation, 700),
      detectionSource:
        detSrc === "deterministic" || detSrc === "both" ? detSrc : "llm",
      pageNumber: finitePositiveInt(h.pageNumber),
      quoteSnippet: cleanShortString(h.quoteSnippet, 260) || undefined,
      verified: Boolean(h.verified),
      citation:
        h.citation && typeof h.citation === "object"
          ? (h.citation as CitationAnchor)
          : undefined,
    });
  }

  const rawFiles = Array.isArray(o.files) ? o.files : [];
  const files: CodeBridgeRepoFile[] = [];
  for (const item of rawFiles.slice(0, 14)) {
    if (!item || typeof item !== "object") continue;
    const f = item as Record<string, unknown>;
    const path = cleanShortString(f.path, 240);
    if (!path) continue;
    files.push({
      path,
      language: cleanShortString(f.language, 32) || inferCodeLanguage(path),
      lineCount: finitePositiveInt(f.lineCount) ?? 1,
      sizeBytes: typeof f.sizeBytes === "number" && Number.isFinite(f.sizeBytes) ? f.sizeBytes : undefined,
      url: cleanShortString(f.url, 400) || undefined,
      content: cleanMultilineString(f.content, 6_000),
      truncated: Boolean(f.truncated),
    });
  }

  const rawRepro =
    o.reproducibility && typeof o.reproducibility === "object"
      ? (o.reproducibility as Record<string, unknown>)
      : {};
  const rawIssues = Array.isArray(rawRepro.issues) ? rawRepro.issues : [];
  const issues: CodeBridgeIssueHint[] = [];
  for (const iss of rawIssues.slice(0, 10)) {
    if (!iss || typeof iss !== "object") continue;
    const iObj = iss as Record<string, unknown>;
    const num = finitePositiveInt(iObj.number);
    const title = cleanShortString(iObj.title, 200);
    const url = cleanShortString(iObj.url, 400);
    if (!num || !title || !url) continue;
    issues.push({
      number: num,
      title,
      url,
      state: iObj.state === "closed" ? "closed" : "open",
      comments: typeof iObj.comments === "number" ? iObj.comments : undefined,
      updatedAt: cleanShortString(iObj.updatedAt, 48) || undefined,
      relevanceNote: cleanShortString(iObj.relevanceNote, 200) || undefined,
    });
  }

  const matchCount = hyperparams.filter((h) => h.status === "match").length;
  const discrepancyCount = hyperparams.filter((h) => h.status === "discrepancy").length;
  const undocumentedCount = hyperparams.filter((h) => h.status === "undocumented").length;

  const validSources = new Set<CodeBridgeDiscoverySource>([
    "user",
    "url",
    "extra",
    "abstract",
    "note",
    "pdf",
    "pdf_link",
    "project_page",
    "hf_papers",
    "arxiv",
    "openalex",
    "github_search",
    "local",
  ]);
  const rawSource = String(r.discoverySource ?? "pdf") as CodeBridgeDiscoverySource;

  const rawAlts = Array.isArray(o.alternateCandidates) ? o.alternateCandidates : [];
  const alternateCandidates: DetectedCodeRepo[] = [];
  for (const item of rawAlts.slice(0, 4)) {
    if (!item || typeof item !== "object") continue;
    const c = item as Record<string, unknown>;
    const altUrl = cleanShortString(c.url, 320);
    const altCanonical = cleanShortString(c.canonicalId, 160);
    if (!altUrl || !altCanonical) continue;
    const altSrc = String(c.source ?? "pdf") as CodeBridgeDiscoverySource;
    alternateCandidates.push({
      url: altUrl,
      canonicalId: altCanonical,
      host: normalizeCodeBridgeHost(c.host),
      owner: cleanShortString(c.owner, 80) || altCanonical.split("/")[0] || "repo",
      name: cleanShortString(c.name, 100) || altCanonical.split("/").pop() || altCanonical,
      branch: cleanShortString(c.branch, 80) || undefined,
      label: cleanShortString(c.label, 160) || altCanonical,
      source: validSources.has(altSrc) ? altSrc : "pdf",
      confidence: typeof c.confidence === "number" && Number.isFinite(c.confidence) ? c.confidence : 0.5,
      pageNumber: finitePositiveInt(c.pageNumber),
    });
  }

  return {
    id: cleanShortString(o.id, 64),
    itemKey: cleanShortString(o.itemKey, 64) || undefined,
    attachmentKey: cleanShortString(o.attachmentKey, 64) || undefined,
    libraryID: typeof o.libraryID === "number" && Number.isFinite(o.libraryID) ? o.libraryID : undefined,
    paperTitle: cleanShortString(o.paperTitle, 260) || "Untitled Paper",
    authorsYear: cleanShortString(o.authorsYear, 120) || undefined,
    title: cleanShortString(o.title, 200) || `Code Bridge: ${canonicalId}`,
    summary: cleanShortString(o.summary, 1100),
    repo: {
      host,
      owner: cleanShortString(r.owner, 80) || canonicalId.split("/")[0] || "repo",
      name: cleanShortString(r.name, 100) || canonicalId.split("/").pop() || canonicalId,
      canonicalId,
      url:
        cleanShortString(r.url, 320) ||
        (host === "gitlab"
          ? `https://gitlab.com/${canonicalId}`
          : host === "huggingface"
            ? `https://huggingface.co/${canonicalId}`
            : host === "codeberg"
              ? `https://codeberg.org/${canonicalId}`
              : host === "bitbucket"
                ? `https://bitbucket.org/${canonicalId}`
                : `https://github.com/${canonicalId}`),
      branch: cleanShortString(r.branch, 80) || "main",
      description: cleanShortString(r.description, 320) || undefined,
      stars: typeof r.stars === "number" && Number.isFinite(r.stars) ? r.stars : undefined,
      license: cleanShortString(r.license, 64) || undefined,
      primaryLanguage: cleanShortString(r.primaryLanguage, 48) || undefined,
      discoverySource: validSources.has(rawSource) ? rawSource : "pdf",
      fromCache: Boolean(r.fromCache),
      fetchedAt: typeof r.fetchedAt === "number" && Number.isFinite(r.fetchedAt) ? r.fetchedAt : Date.now(),
      totalTreeFiles: typeof r.totalTreeFiles === "number" && Number.isFinite(r.totalTreeFiles) ? r.totalTreeFiles : files.length,
      indexedFileCount: typeof r.indexedFileCount === "number" && Number.isFinite(r.indexedFileCount) ? r.indexedFileCount : files.length,
      localOnly: Boolean(r.localOnly),
    },
    ...(alternateCandidates.length > 0 ? { alternateCandidates } : {}),
    mappings,
    hyperparams,
    matchCount,
    discrepancyCount,
    undocumentedCount,
    reproducibility: {
      verdict: normalizeReproVerdict(rawRepro.verdict),
      summary: cleanShortString(rawRepro.summary, 600),
      dependencies: Array.isArray(rawRepro.dependencies)
        ? rawRepro.dependencies.map((d) => cleanShortString(d, 80)).filter(Boolean).slice(0, 20)
        : [],
      hardwareNotes: cleanShortString(rawRepro.hardwareNotes, 320) || undefined,
      missingArtifacts: Array.isArray(rawRepro.missingArtifacts)
        ? rawRepro.missingArtifacts.map((d) => cleanShortString(d, 180)).filter(Boolean).slice(0, 12)
        : [],
      entryCommands: Array.isArray(rawRepro.entryCommands)
        ? rawRepro.entryCommands.map((d) => cleanShortString(d, 220)).filter(Boolean).slice(0, 8)
        : [],
      issues,
    },
    files,
    privacyLocalOnly: Boolean(o.privacyLocalOnly),
    model: cleanShortString(o.model, 120) || undefined,
    createdAt: typeof o.createdAt === "number" && Number.isFinite(o.createdAt) ? o.createdAt : Date.now(),
    updatedAt: typeof o.updatedAt === "number" && Number.isFinite(o.updatedAt) ? o.updatedAt : Date.now(),
  };
}

export function exportCodeBridgeToMarkdown(report: CodeBridgeReport): string {
  const lines: string[] = [
    `# ${report.title}`,
    "",
    `- **Paper:** ${report.paperTitle}${report.authorsYear ? ` (${report.authorsYear})` : ""}`,
    `- **Repository:** [${report.repo.canonicalId}](${report.repo.url}) (\`${report.repo.branch}\`)${
      report.repo.stars !== undefined ? ` · ★ ${report.repo.stars}` : ""
    }${report.repo.license ? ` · ${report.repo.license}` : ""}`,
    `- **Hyperparameter Audit:** ${report.discrepancyCount} Discrepancies · ${report.undocumentedCount} Undocumented · ${report.matchCount} Matches`,
    "",
    report.summary,
    "",
  ];

  if (report.mappings.length > 0) {
    lines.push("## Equation & Algorithm ↔ Source Mapping", "");
    for (const m of report.mappings) {
      const loc = m.startLine
        ? `${m.filePath}#L${m.startLine}${m.endLine && m.endLine > m.startLine ? `-L${m.endLine}` : ""}`
        : m.filePath;
      const locLink = m.fileUrl ? `[\`${loc}\`](${m.fileUrl})` : `\`${loc}\``;
      const pageTag = m.pageNumber ? ` [p. ${m.pageNumber}]` : "";
      lines.push(`### ${m.paperRef} — ${m.title}${pageTag}`);
      lines.push(`- **Source:** ${locLink}`);
      lines.push(`- **Explanation:** ${m.explanation}`);
      if (m.implementationNotes) {
        lines.push(`- **Implementation Notes:** ${m.implementationNotes}`);
      }
      if (m.codeSnippet) {
        const lang = inferCodeLanguage(m.filePath);
        lines.push("", "```" + lang, m.codeSnippet, "```", "");
      } else {
        lines.push("");
      }
    }
  }

  if (report.hyperparams.length > 0) {
    lines.push("## Paper vs. Code Hyperparameter Audit", "");
    lines.push("| Parameter | Status | Paper | Code | Location | Notes |");
    lines.push("| :--- | :--- | :--- | :--- | :--- | :--- |");
    for (const h of report.hyperparams) {
      const statusBadge =
        h.status === "discrepancy"
          ? "Discrepancy"
          : h.status === "undocumented"
            ? "Undocumented"
            : "Matches";
      const paperCol = `${h.paperValue ?? "—"}${h.pageNumber ? ` (p. ${h.pageNumber})` : ""}`;
      const codeCol = h.codeValue ?? "—";
      const locText = h.filePath
        ? `${h.filePath}${h.startLine ? `#L${h.startLine}` : ""}`
        : "—";
      const locCol = h.fileUrl ? `[${locText}](${h.fileUrl})` : locText;
      const notes = h.explanation.replace(/\|/g, "\\|").replace(/\n/g, " ");
      lines.push(`| ${h.name} | ${statusBadge} | ${paperCol} | ${codeCol} | ${locCol} | ${notes} |`);
    }
    lines.push("");
  }

  lines.push("## Reproducibility Readiness", "");
  lines.push(`- **Verdict:** ${report.reproducibility.verdict.toUpperCase()}`);
  lines.push(`- **Assessment:** ${report.reproducibility.summary}`);
  if (report.reproducibility.hardwareNotes) {
    lines.push(`- **Hardware / Compute:** ${report.reproducibility.hardwareNotes}`);
  }
  if (report.reproducibility.dependencies.length > 0) {
    lines.push(`- **Key Dependencies:** ${report.reproducibility.dependencies.map((d) => `\`${d}\``).join(", ")}`);
  }
  if (report.reproducibility.entryCommands.length > 0) {
    lines.push("- **Entry Commands:**");
    for (const cmd of report.reproducibility.entryCommands) {
      lines.push(`  - \`${cmd}\``);
    }
  }
  if (report.reproducibility.missingArtifacts.length > 0) {
    lines.push("- **Missing / External Artifacts:**");
    for (const art of report.reproducibility.missingArtifacts) {
      lines.push(`  - ${art}`);
    }
  }
  if (report.reproducibility.issues.length > 0) {
    lines.push("", "### Open GitHub Issues Relevant to Reproduction", "");
    for (const iss of report.reproducibility.issues) {
      lines.push(`- [#${iss.number}](${iss.url}): ${iss.title}`);
    }
  }

  return lines.join("\n").trim() + "\n";
}

export function buildCodeBridgeFollowUpPrompt(
  report: CodeBridgeReport,
  mapping?: CodeBridgeEquationMapping,
): string {
  if (mapping) {
    const loc = mapping.startLine
      ? `${mapping.filePath}#L${mapping.startLine}${mapping.endLine && mapping.endLine > mapping.startLine ? `-L${mapping.endLine}` : ""}`
      : mapping.filePath;
    const snippetBlock = mapping.codeSnippet
      ? `\n\n\`\`\`${inferCodeLanguage(mapping.filePath)}\n${mapping.codeSnippet.slice(0, 1200)}\n\`\`\``
      : "";
    return `Walk through \`${loc}\` from ${report.repo.canonicalId} line by line against ${mapping.paperRef}${
      mapping.pageNumber ? ` (p. ${mapping.pageNumber})` : ""
    } (${mapping.title}), highlighting every mathematical equivalence, numerical stability detail, or subtle difference.${snippetBlock}`;
  }
  return `Based on our Code Bridge audit of ${report.repo.canonicalId} (${report.discrepancyCount} discrepancies, ${report.undocumentedCount} undocumented settings), explain which implementation differences matter most if I want to reproduce the paper's main results.`;
}

export function buildCodeBridgeToyReproFocus(
  report: CodeBridgeReport,
  mapping?: CodeBridgeEquationMapping,
): { focusHint: string; seedEquationLatex?: string } {
  if (mapping) {
    const loc = mapping.startLine
      ? `${mapping.filePath}#L${mapping.startLine}${mapping.endLine ? `-L${mapping.endLine}` : ""}`
      : mapping.filePath;
    return {
      focusHint: `Minimal synthetic toy reproduction of ${mapping.paperRef} (${mapping.title}), faithfully mirroring ${loc} from ${report.repo.canonicalId}`,
      seedEquationLatex: mapping.symbolOrFormula,
    };
  }
  return {
    focusHint: `Minimal runnable toy reproduction of the core algorithm in ${report.paperTitle}, aligned with ${report.repo.canonicalId}`,
  };
}
