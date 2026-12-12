import type {
  ApiWireStyle,
  CodeExecutionDetail,
  EmbeddingResult,
  GeneratedAudioOutput,
  GeneratedFileOutput,
  GeneratedImageOutput,
  LlmChatMessage,
  ModelCapabilities,
  NativeServerToolKind,
  ProviderProfile,
  ProviderWebGroundingSpan,
  ProviderWebSource,
  ReasoningEffort,
  SamplingParameters,
  TokenUsage,
  ToolActivityRecord,
  ToolCall,
  ToolDefinition,
} from "../types";
import {
  isDedicatedImageGenerationModel,
  lookupModelContextWindow,
  normalizeBaseUrl,
  parseModelReleaseTimestampMs,
  resolveApiStyle,
  resolveModelCapabilities,
  sanitizeContextWindowValue,
  sortModelsByReleaseRecency,
  type FetchedModelEntry,
} from "./catalog";
import {
  resolveEffectiveSamplingParams,
  type SamplingFieldName,
} from "../sampling";
import { ANTHROPIC_FILES_BETA } from "./fileUpload";
import type { SseEvent } from "./sse";

export interface BuiltProviderRequest {
  url: string;
  headers: Record<string, string>;
  body: Record<string, unknown>;
}

export interface ToolCallDelta {
  index: number;
  id?: string;
  name?: string;
  argumentsDelta?: string;
  /** Authoritative full JSON arguments string (e.g. OpenAI Responses `output_item.done` / `function_call_arguments.done`). */
  argumentsFull?: string;
}

export interface ProviderGeneratedFileRef {
  provider: "claude" | "openai";
  fileId: string;
  containerId?: string;
  filename?: string;
}

export interface ParsedStreamChunk {
  textDelta?: string;
  reasoningDelta?: string;
  reasoningStarted?: boolean;
  reasoningEnded?: boolean;
  reasoningSignatureDelta?: string;
  /** Content block index for thinking blocks (preserves per-block cryptographic signatures on Claude) */
  reasoningBlockIndex?: number;
  /** Content block index closed by `content_block_stop` on Claude streams */
  stoppedBlockIndex?: number;
  /** Verbatim Anthropic `content_block_start` payload for lossless multi-turn tool continuation */
  anthropicBlockStart?: { index: number; block: Record<string, unknown> };
  /** Verbatim Anthropic `content_block_delta` payload for lossless multi-turn tool continuation */
  anthropicBlockDelta?: { index: number; delta: Record<string, unknown> };
  /** Verbatim Gemini `candidates[0].content.parts` items (preserves all thoughtSignatures and code execution blocks) */
  geminiRawParts?: Array<Record<string, unknown>>;
  /** Verbatim OpenAI Responses API `response.output_item.done` item for stateless encrypted reasoning replay */
  openAiOutputItem?: { index: number; item: Record<string, unknown> };
  /** Full authoritative `response.output` array from OpenAI Responses API `response.completed` */
  openAiCompletedOutput?: Array<Record<string, unknown>>;
  /** Identifies whether an OpenAI-compatible Chat Completions endpoint streamed `reasoning_content` (DeepSeek/Kimi/Qwen) or `reasoning` (OpenRouter) */
  openAiReasoningField?: "reasoning_content" | "reasoning";
  /** Verbatim OpenRouter `delta.reasoning_details` objects for lossless multi-turn reasoning replay */
  openAiReasoningDetailsDelta?: Array<Record<string, unknown>>;
  image?: GeneratedImageOutput;
  extraImages?: GeneratedImageOutput[];
  audio?: GeneratedAudioOutput;
  /** Non-image inline file artifacts returned directly in stream chunks (e.g. Gemini inlineData CSV/JSON/PDF) */
  files?: GeneratedFileOutput[];
  /** Container/sandbox file references emitted by server-side Code Execution / Code Interpreter tools */
  generatedFiles?: ProviderGeneratedFileRef[];
  /** OpenAI Code Interpreter container ID seen in `code_interpreter_call` items (for fallback file discovery) */
  openAiCodeInterpreterContainerId?: string;
  toolCallDeltas?: ToolCallDelta[];
  completedToolCalls?: ToolCall[];
  /** Live status updates for provider-executed built-in server tools */
  serverToolActivities?: ToolActivityRecord[];
  /** Content block index belonging to a provider server tool (prevents input_json_delta leaking into client tool calls) */
  serverToolBlockIndex?: number;
  /** Grounded web sources/citations returned by provider built-in search/fetch tools */
  webSources?: ProviderWebSource[];
  /** Exact inline text spans/offsets grounded by web sources (Gemini groundingSupports / OpenAI url_citation) */
  webGroundingSpans?: ProviderWebGroundingSpan[];
  /** Provider stop / finish reason (e.g., Anthropic `end_turn`, `pause_turn`, `max_tokens`, `tool_use`) */
  stopReason?: string;
  /** Mid-stream upstream error payload (e.g. Anthropic `error` or OpenAI `response.failed`) */
  streamError?: string;
  usage?: Partial<TokenUsage>;
  done?: boolean;
}

export function resolveEffectiveNativeServerTools(
  profile: ProviderProfile,
  caps: ModelCapabilities,
  enableNativeTools?: boolean,
  disabledNativeTools?: ReadonlySet<NativeServerToolKind>,
): NativeServerToolKind[] {
  if (
    !enableNativeTools ||
    profile.category === "other" ||
    caps.isEmbeddingModel ||
    !caps.supportsTools
  ) {
    return [];
  }
  const supported = caps.nativeServerTools ?? [];
  if (!disabledNativeTools || disabledNativeTools.size === 0) {
    return [...supported];
  }
  return supported.filter((tool) => !disabledNativeTools.has(tool));
}

function normalizeWebSource(
  url: unknown,
  title?: unknown,
  cited?: boolean,
): ProviderWebSource | null {
  if (typeof url !== "string") return null;
  const trimmedUrl = url.trim();
  if (!/^https?:\/\//i.test(trimmedUrl)) return null;
  let cleanTitle = typeof title === "string" ? title.replace(/\s+/g, " ").trim() : "";
  if (!cleanTitle) {
    try {
      cleanTitle = new URL(trimmedUrl).hostname.replace(/^www\./i, "");
    } catch {
      cleanTitle = trimmedUrl;
    }
  }
  return cited ? { title: cleanTitle, url: trimmedUrl, cited: true } : { title: cleanTitle, url: trimmedUrl };
}

function formatClaudeServerToolLabel(rawName: unknown): string {
  const name = typeof rawName === "string" ? rawName.trim().toLowerCase() : "";
  if (name.includes("web_search")) return "Web Search";
  if (name.includes("web_fetch")) return "Web Fetch";
  if (name.includes("code_execution") || name.includes("bash") || name.includes("text_editor")) {
    return "Code Execution";
  }
  return name || "Server Tool";
}

function parseDataImageUri(uri: unknown): GeneratedImageOutput | null {
  if (typeof uri !== "string") return null;
  const match = uri.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,([A-Za-z0-9+/=\s]+)$/);
  if (!match?.[1] || !match[2]) return null;
  return {
    mimeType: match[1].toLowerCase(),
    dataBase64: match[2].replace(/\s+/g, ""),
  };
}

function decodeBase64ToBytesSafe(dataBase64: string): Uint8Array | null {
  try {
    const clean = dataBase64.replace(/\s+/g, "");
    const bin = atob(clean);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) {
      bytes[i] = bin.charCodeAt(i);
    }
    return bytes;
  } catch {
    return null;
  }
}

function buildInlineGeneratedFile(
  mimeType: string,
  dataBase64: string,
  fallbackIndex: number,
): GeneratedFileOutput {
  const cleanMime = mimeType.split(";")[0]?.trim().toLowerCase() || "application/octet-stream";
  const cleanB64 = dataBase64.replace(/\s+/g, "");
  const bytes = decodeBase64ToBytesSafe(cleanB64);
  const byteSize = bytes ? bytes.byteLength : Math.floor((cleanB64.length * 3) / 4);
  const isPdf = cleanMime === "application/pdf";
  const isText =
    cleanMime.startsWith("text/") ||
    cleanMime === "application/json" ||
    cleanMime === "application/xml" ||
    cleanMime === "application/javascript" ||
    cleanMime === "application/x-python-code" ||
    cleanMime.endsWith("+json") ||
    cleanMime.endsWith("+xml");
  const ext = isPdf
    ? "pdf"
    : cleanMime === "text/csv"
      ? "csv"
      : cleanMime === "text/tab-separated-values"
        ? "tsv"
        : cleanMime === "application/json" || cleanMime.endsWith("+json")
          ? "json"
          : cleanMime === "text/markdown"
            ? "md"
            : cleanMime === "text/html"
              ? "html"
              : cleanMime === "text/x-python" || cleanMime === "application/x-python-code"
                ? "py"
                : cleanMime.includes("spreadsheetml")
                  ? "xlsx"
                  : cleanMime.includes("wordprocessingml")
                    ? "docx"
                    : cleanMime.includes("zip")
                      ? "zip"
                      : isText
                        ? "txt"
                        : "bin";
  let textContent: string | undefined;
  if (isText && bytes && bytes.byteLength > 0) {
    try {
      textContent = new TextDecoder("utf-8", { fatal: false })
        .decode(bytes.subarray(0, Math.min(bytes.byteLength, 64_000)))
        .slice(0, 32_000);
    } catch {
      // Ignore decode failure
    }
  }
  return {
    name: `execution-output-${fallbackIndex}.${ext}`,
    mimeType: cleanMime,
    kind: isPdf ? "pdf" : isText ? "text" : "binary",
    dataBase64: cleanB64,
    byteSize,
    ...(textContent ? { textContent } : {}),
  };
}

/**
 * Recursively extracts Anthropic server-side Code Execution generated file IDs
 * (`bash_code_execution_output` / `code_execution_output` blocks carrying `file_id`)
 * from `*_tool_result` content payloads.
 */
export function extractClaudeCodeExecutionFiles(content: unknown): ProviderGeneratedFileRef[] {
  const out: ProviderGeneratedFileRef[] = [];
  const seen = new Set<string>();

  const walk = (node: unknown, depth: number): void => {
    if (!node || depth > 5) return;
    if (Array.isArray(node)) {
      for (const entry of node) {
        walk(entry, depth + 1);
      }
      return;
    }
    if (typeof node !== "object") return;
    const rec = node as Record<string, unknown>;
    const rawFileId = typeof rec.file_id === "string" ? rec.file_id.trim() : "";
    if (rawFileId && !seen.has(rawFileId)) {
      seen.add(rawFileId);
      const rawName =
        typeof rec.filename === "string"
          ? rec.filename.trim()
          : typeof rec.name === "string"
            ? rec.name.trim()
            : "";
      out.push({
        provider: "claude",
        fileId: rawFileId,
        ...(rawName ? { filename: rawName } : {}),
      });
    }
    if (rec.content !== undefined) {
      walk(rec.content, depth + 1);
    }
    if (rec.files !== undefined) {
      walk(rec.files, depth + 1);
    }
    if (rec.outputs !== undefined) {
      walk(rec.outputs, depth + 1);
    }
  };

  walk(content, 0);
  return out;
}

/**
 * Extracts OpenAI Responses API `container_file_citation` references and `code_interpreter_call`
 * container IDs from output items (either streamed `output_item.done` or `response.completed`).
 */
export function extractOpenAiContainerFiles(
  items: ReadonlyArray<Record<string, unknown>>,
): {
  files: ProviderGeneratedFileRef[];
  containerIds: string[];
} {
  const files: ProviderGeneratedFileRef[] = [];
  const seenFiles = new Set<string>();
  const containerIds: string[] = [];
  const seenContainers = new Set<string>();

  const pushFile = (containerId: string, fileId: string, filename?: string) => {
    const cid = containerId.trim();
    const fid = fileId.trim();
    if (!cid || !fid) return;
    const key = `${cid}:${fid}`;
    if (seenFiles.has(key)) return;
    seenFiles.add(key);
    const cleanName = filename?.trim();
    files.push({
      provider: "openai",
      containerId: cid,
      fileId: fid,
      ...(cleanName ? { filename: cleanName } : {}),
    });
  };

  const pushContainer = (containerId: unknown) => {
    if (typeof containerId !== "string") return;
    const cid = containerId.trim();
    if (!cid || seenContainers.has(cid)) return;
    seenContainers.add(cid);
    containerIds.push(cid);
  };

  for (const item of items) {
    if (!item || typeof item !== "object") continue;
    const itemType = typeof item.type === "string" ? item.type : "";
    if (itemType === "code_interpreter_call") {
      const parentCid = typeof item.container_id === "string" ? item.container_id.trim() : "";
      if (parentCid) pushContainer(parentCid);
      if (Array.isArray(item.outputs)) {
        for (const rawOut of item.outputs) {
          if (!rawOut || typeof rawOut !== "object") continue;
          const outRec = rawOut as Record<string, unknown>;
          const cid =
            typeof outRec.container_id === "string" && outRec.container_id.trim()
              ? outRec.container_id.trim()
              : parentCid;
          const fid = typeof outRec.file_id === "string" ? outRec.file_id.trim() : "";
          const fname = typeof outRec.filename === "string" ? outRec.filename : undefined;
          if (cid && fid) {
            pushFile(cid, fid, fname);
          }
        }
      }
    } else if (itemType === "message" && Array.isArray(item.content)) {
      for (const rawPart of item.content) {
        if (!rawPart || typeof rawPart !== "object") continue;
        const part = rawPart as Record<string, unknown>;
        if (!Array.isArray(part.annotations)) continue;
        for (const rawAnn of part.annotations) {
          if (!rawAnn || typeof rawAnn !== "object") continue;
          const ann = rawAnn as Record<string, unknown>;
          if (
            ann.type === "container_file_citation" &&
            typeof ann.container_id === "string" &&
            typeof ann.file_id === "string"
          ) {
            pushFile(
              ann.container_id,
              ann.file_id,
              typeof ann.filename === "string" ? ann.filename : undefined,
            );
          }
        }
      }
    }
  }

  return { files, containerIds };
}

const ANTHROPIC_BUDGET_MAP: Record<Exclude<ReasoningEffort, "off">, number> = {
  minimal: 1024,
  low: 2048,
  medium: 8192,
  high: 16384,
  xhigh: 24576,
  max: 32768,
};

const GEMINI_BUDGET_MAP: Record<ReasoningEffort, number> = {
  off: 0,
  minimal: 512,
  low: 1024,
  medium: 8192,
  high: 24576,
  xhigh: 24576,
  max: 24576,
};

let geminiSyntheticCallSeq = 0;

function stripFencedJson(raw: string): string {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return fenced?.[1] ? fenced[1].trim() : trimmed;
}

export function safeParseToolArguments(rawJson: string): Record<string, unknown> {
  const cleaned = stripFencedJson(rawJson);
  if (!cleaned) {
    return {};
  }
  const tryParseObject = (input: string, depth = 0): { ok: true; value: unknown } | { ok: false } => {
    try {
      const parsed = JSON.parse(input) as unknown;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return { ok: true, value: parsed };
      }
      // Some OpenAI-compatible models (DeepSeek/Qwen/Ollama) double-encode JSON tool args as a string
      if (typeof parsed === "string" && depth < 2) {
        const inner = stripFencedJson(parsed);
        if (inner.startsWith("{") && inner.endsWith("}")) {
          const nested = tryParseObject(inner, depth + 1);
          if (nested.ok && nested.value && typeof nested.value === "object" && !Array.isArray(nested.value)) {
            return nested;
          }
        }
      }
      return { ok: true, value: parsed };
    } catch {
      return { ok: false };
    }
  };

  const direct = tryParseObject(cleaned);
  if (direct.ok) {
    if (direct.value && typeof direct.value === "object" && !Array.isArray(direct.value)) {
      return direct.value as Record<string, unknown>;
    }
    return { value: direct.value };
  }

  // Fallback: recover the first balanced/outermost JSON object if surrounded by stray text
  const firstBrace = cleaned.indexOf("{");
  const lastBrace = cleaned.lastIndexOf("}");
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    const recovered = tryParseObject(cleaned.slice(firstBrace, lastBrace + 1));
    if (
      recovered.ok &&
      recovered.value &&
      typeof recovered.value === "object" &&
      !Array.isArray(recovered.value)
    ) {
      return recovered.value as Record<string, unknown>;
    }
  }

  return {};
}

const UNSUPPORTED_SCHEMA_META_KEYS = new Set([
  "$schema",
  "$id",
  "$comment",
  "$vocabulary",
  "$defs",
  "definitions",
]);

function resolveLocalSchemaRef(
  ref: string,
  defs: Record<string, unknown>,
  seenRefs: Set<string>,
): unknown {
  const match = ref.match(/^#\/(?:\$defs|definitions)\/(.+)$/);
  if (!match?.[1] || seenRefs.has(ref)) return null;
  const key = match[1].replace(/~1/g, "/").replace(/~0/g, "~");
  return defs[key] ?? null;
}

function sanitizeSchemaNode(
  node: unknown,
  isRoot: boolean,
  defs: Record<string, unknown> = {},
  seenRefs: Set<string> = new Set(),
): Record<string, unknown> {
  if (!node || typeof node !== "object" || Array.isArray(node)) {
    return isRoot ? { type: "object", properties: {} } : {};
  }

  const source = node as Record<string, unknown>;

  // Collect local `$defs` / `definitions` at root or nested nodes so `$ref` can be inlined safely
  let activeDefs = defs;
  const rawDefs =
    (source.$defs && typeof source.$defs === "object" && !Array.isArray(source.$defs)
      ? (source.$defs as Record<string, unknown>)
      : null) ??
    (source.definitions && typeof source.definitions === "object" && !Array.isArray(source.definitions)
      ? (source.definitions as Record<string, unknown>)
      : null);
  if (rawDefs) {
    activeDefs = { ...defs, ...rawDefs };
  }

  // Inline local `$ref` pointers (common in FastMCP / Pydantic MCP servers)
  if (typeof source.$ref === "string") {
    const resolved = resolveLocalSchemaRef(source.$ref, activeDefs, seenRefs);
    if (resolved && typeof resolved === "object") {
      const nextSeen = new Set(seenRefs);
      nextSeen.add(source.$ref);
      const merged: Record<string, unknown> = { ...(resolved as Record<string, unknown>) };
      for (const [k, v] of Object.entries(source)) {
        if (k !== "$ref" && v !== undefined) merged[k] = v;
      }
      return sanitizeSchemaNode(merged, isRoot, activeDefs, nextSeen);
    }
  }

  const out: Record<string, unknown> = {};

  for (const [key, value] of Object.entries(source)) {
    if (UNSUPPORTED_SCHEMA_META_KEYS.has(key) || key === "$ref" || value === undefined) {
      continue;
    }
    if (key === "type" && Array.isArray(value)) {
      // Normalize JSON Schema union arrays like `type: ["string", "null"]` -> `type: "string"`
      const nonNull = value.filter((t): t is string => typeof t === "string" && t !== "null");
      if (nonNull.length === 1) {
        out.type = nonNull[0];
      } else if (nonNull.length > 1) {
        out.anyOf = nonNull.map((t) => ({ type: t }));
      }
    } else if (key === "properties" && value && typeof value === "object" && !Array.isArray(value)) {
      const nextProps: Record<string, unknown> = {};
      for (const [propName, propSchema] of Object.entries(value as Record<string, unknown>)) {
        if (propName) {
          nextProps[propName] = sanitizeSchemaNode(propSchema, false, activeDefs, seenRefs);
        }
      }
      out.properties = nextProps;
    } else if (key === "items") {
      if (Array.isArray(value)) {
        // Collapse draft-07 tuple array `items: [...]` into a single valid schema object
        const sanitizedEntries = value
          .map((entry) => sanitizeSchemaNode(entry, false, activeDefs, seenRefs))
          .filter((entry) => Object.keys(entry).length > 0);
        out.items =
          sanitizedEntries.length === 0
            ? { type: "string" }
            : sanitizedEntries.length === 1
              ? sanitizedEntries[0]
              : { anyOf: sanitizedEntries };
      } else if (value && typeof value === "object") {
        out.items = sanitizeSchemaNode(value, false, activeDefs, seenRefs);
      }
    } else if (key === "additionalProperties") {
      if (typeof value === "boolean") {
        out.additionalProperties = value;
      } else if (value && typeof value === "object" && !Array.isArray(value)) {
        out.additionalProperties = sanitizeSchemaNode(value, false, activeDefs, seenRefs);
      }
    } else if ((key === "anyOf" || key === "oneOf" || key === "allOf") && Array.isArray(value)) {
      out[key] = value.map((entry) => sanitizeSchemaNode(entry, false, activeDefs, seenRefs));
    } else if (key === "required" && Array.isArray(value)) {
      const deduped = Array.from(
        new Set(value.filter((entry): entry is string => typeof entry === "string" && entry.trim().length > 0)),
      );
      if (deduped.length > 0) {
        out.required = deduped;
      }
    } else {
      out[key] = value;
    }
  }

  // Ensure every `type: "array"` node defines an `items` schema (required by OpenAI & Gemini)
  if (out.type === "array" && (!out.items || typeof out.items !== "object" || Array.isArray(out.items))) {
    out.items = { type: "string" };
  }

  if (isRoot) {
    out.type = "object";
    if (!out.properties || typeof out.properties !== "object" || Array.isArray(out.properties)) {
      out.properties = {};
    }
  } else if (
    out.type === "object" &&
    (!out.properties || typeof out.properties !== "object" || Array.isArray(out.properties)) &&
    out.additionalProperties === undefined
  ) {
    out.properties = {};
  }

  // Prune orphan `required` entries absent from `properties` when `properties` is present
  if (
    Array.isArray(out.required) &&
    out.properties &&
    typeof out.properties === "object" &&
    !Array.isArray(out.properties)
  ) {
    const propKeys = new Set(Object.keys(out.properties as Record<string, unknown>));
    const validRequired = (out.required as string[]).filter((k) => propKeys.has(k));
    if (validRequired.length > 0) {
      out.required = validRequired;
    } else {
      delete out.required;
    }
  }

  return out;
}

/**
 * Normalizes a tool's JSON Schema so built-in Zotero tools and arbitrary external MCP server tools
 * are accepted consistently across Claude (`input_schema`), OpenAI (`parameters`), and Gemini (`parametersJsonSchema`).
 */
export function normalizeToolParametersSchema(schema: unknown): Record<string, unknown> {
  return sanitizeSchemaNode(schema, true);
}

function sanitizeToolDefinitions(
  tools?: ToolDefinition[],
  reservedNames?: ReadonlySet<string>,
): ToolDefinition[] {
  if (!tools || tools.length === 0) {
    return [];
  }
  const seen = new Set<string>();
  const sanitized: ToolDefinition[] = [];
  for (const tool of tools) {
    const name = typeof tool?.name === "string" ? tool.name.trim() : "";
    if (!name || seen.has(name) || reservedNames?.has(name)) {
      continue;
    }
    seen.add(name);
    sanitized.push({
      name,
      description:
        typeof tool.description === "string" && tool.description.trim()
          ? tool.description
          : name,
      parameters: normalizeToolParametersSchema(tool.parameters),
    });
  }
  return sanitized;
}

const SUPPORTED_RASTER_IMAGE_MIMES = new Set([
  "image/png",
  "image/jpeg",
  "image/jpg",
  "image/webp",
  "image/gif",
]);

function normalizeRasterImageMime(mimeType: string): string | null {
  const lower = (mimeType || "").trim().toLowerCase();
  if (lower === "image/jpg") return "image/jpeg";
  if (SUPPORTED_RASTER_IMAGE_MIMES.has(lower)) return lower;
  return null;
}

function decodeBase64Utf8Safe(base64: string, maxChars = 8_000): string | null {
  try {
    if (typeof atob !== "function") return null;
    const bin = atob(base64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) {
      bytes[i] = bin.charCodeAt(i);
    }
    const decoded = new TextDecoder("utf-8", { fatal: false }).decode(bytes).trim();
    if (!decoded) return null;
    return decoded.length > maxChars ? `${decoded.slice(0, maxChars)}\n...[truncated]` : decoded;
  } catch {
    return null;
  }
}

/**
 * Adapts a provider-agnostic multimodal conversation history to the exact capabilities of the
 * currently selected model/provider so switching between ANY models (vision ↔ text-only,
 * OpenAI ↔ Claude ↔ Gemini ↔ Ollama/OpenRouter) preserves context without HTTP 400 errors.
 */
export function adaptMessagesForModelCapabilities(
  messages: LlmChatMessage[],
  options: {
    supportsVision: boolean;
    allowOpaqueCompaction: boolean;
    modelName?: string;
  },
): LlmChatMessage[] {
  const { supportsVision, allowOpaqueCompaction, modelName } = options;
  const adapted: LlmChatMessage[] = [];

  for (const msg of messages) {
    const nextParts: LlmChatMessage["parts"] = [];
    for (const part of msg.parts) {
      if (part.type === "compaction") {
        if (allowOpaqueCompaction) {
          nextParts.push(part);
        }
        continue;
      }
      if (part.type === "image") {
        const rasterMime = normalizeRasterImageMime(part.mimeType);
        if (supportsVision && rasterMime) {
          nextParts.push(
            rasterMime === part.mimeType ? part : { ...part, mimeType: rasterMime },
          );
          continue;
        }
        if (part.mimeType.toLowerCase().includes("svg")) {
          const svgText = decodeBase64Utf8Safe(part.dataBase64, 6_000);
          nextParts.push({
            type: "text",
            text: svgText
              ? `[SVG image from conversation]\n\`\`\`svg\n${svgText}\n\`\`\``
              : `[SVG image from conversation (${part.mimeType})]`,
          });
          continue;
        }
        nextParts.push({
          type: "text",
          text: `[Image from conversation (${part.mimeType}) — raw image pixels omitted because the active model${modelName ? ` "${modelName}"` : ""} does not accept direct image input; use any surrounding descriptions in this thread]`,
        });
        continue;
      }
      nextParts.push(part);
    }
    if (nextParts.length > 0) {
      adapted.push({ role: msg.role, parts: nextParts });
    }
  }

  return adapted;
}

function mergeCustomHeaders(
  base: Record<string, string>,
  custom?: Record<string, string>,
): Record<string, string> {
  if (!custom) {
    return base;
  }
  const merged = { ...base };
  for (const [k, v] of Object.entries(custom)) {
    const key = k.trim();
    if (key && typeof v === "string" && v.trim()) {
      merged[key] = v.trim();
    }
  }
  return merged;
}

function buildOpenAiResponsesInput(messages: LlmChatMessage[]): {
  instructions?: string;
  input: Array<Record<string, unknown>>;
} {
  const instructionsParts: string[] = [];
  const input: Array<Record<string, unknown>> = [];

  for (const msg of messages) {
    if (msg.role === "system") {
      const text = msg.parts
        .filter((p): p is { type: "text"; text: string } => p.type === "text")
        .map((p) => p.text)
        .join("\n")
        .trim();
      if (text) {
        instructionsParts.push(text);
      }
      continue;
    }

    const toolResults = msg.parts.filter(
      (p): p is Extract<LlmChatMessage["parts"][number], { type: "tool_result" }> =>
        p.type === "tool_result",
    );
    if (toolResults.length > 0) {
      for (const tr of toolResults) {
        if (tr.toolResult.images && tr.toolResult.images.length > 0) {
          input.push({
            type: "function_call_output",
            call_id: tr.toolResult.toolCallId,
            output: [
              { type: "input_text", text: tr.toolResult.content },
              ...tr.toolResult.images.map((img) => ({
                type: "input_image",
                image_url: `data:${img.mimeType};base64,${img.dataBase64}`,
                detail: "high",
              })),
            ],
          });
        } else {
          input.push({
            type: "function_call_output",
            call_id: tr.toolResult.toolCallId,
            output: tr.toolResult.content,
          });
        }
      }
      continue;
    }

    const compactionParts = msg.parts.filter(
      (p): p is { type: "compaction"; encryptedContent: string } => p.type === "compaction",
    );
    if (compactionParts.length > 0) {
      for (const cp of compactionParts) {
        input.push({
          type: "compaction",
          encrypted_content: cp.encryptedContent,
        });
      }
      continue;
    }

    const toolCalls = msg.parts.filter(
      (p): p is Extract<LlmChatMessage["parts"][number], { type: "tool_call" }> =>
        p.type === "tool_call",
    );
    const textParts = msg.parts.filter(
      (p): p is { type: "text"; text: string } => p.type === "text",
    );
    const imageParts = msg.parts.filter(
      (p): p is { type: "image"; mimeType: string; dataBase64: string } => p.type === "image",
    );

    if (msg.role === "assistant") {
      const rawOutputItems = msg.parts.filter(
        (p): p is Extract<LlmChatMessage["parts"][number], { type: "raw_openai_output_item" }> =>
          p.type === "raw_openai_output_item",
      );
      if (rawOutputItems.length > 0) {
        for (const rawPart of rawOutputItems) {
          input.push(rawPart.item);
        }
        continue;
      }
      const assistantText = textParts.map((p) => p.text).join("\n").trim();
      const effectiveAssistantText =
        assistantText || (imageParts.length > 0 ? "[Generated image]" : "");
      if (effectiveAssistantText) {
        input.push({
          role: "assistant",
          content: [{ type: "output_text", text: effectiveAssistantText }],
        });
      }
      for (const tc of toolCalls) {
        input.push({
          type: "function_call",
          call_id: tc.toolCall.id,
          name: tc.toolCall.name,
          arguments: tc.toolCall.argumentsJson || JSON.stringify(tc.toolCall.parsedArguments),
        });
      }
      continue;
    }

    const content: Array<Record<string, unknown>> = [];
    for (const part of msg.parts) {
      if (part.type === "text" && part.text.length > 0) {
        content.push({ type: "input_text", text: part.text });
      } else if (part.type === "image") {
        const rasterMime = normalizeRasterImageMime(part.mimeType);
        if (rasterMime) {
          content.push({
            type: "input_image",
            image_url: `data:${rasterMime};base64,${part.dataBase64}`,
          });
        } else {
          content.push({
            type: "input_text",
            text: `[Attached image (${part.mimeType})]`,
          });
        }
      } else if (part.type === "pdf_document") {
        if (part.fileId) {
          content.push({
            type: "input_file",
            file_id: part.fileId,
          });
        } else if (part.dataBase64) {
          content.push({
            type: "input_file",
            filename: part.filename,
            file_data: `data:application/pdf;base64,${part.dataBase64}`,
          });
        }
      }
    }
    if (content.length > 0) {
      input.push({ role: "user", content });
    } else if (imageParts.length === 0 && textParts.length > 0) {
      input.push({
        role: "user",
        content: [{ type: "input_text", text: textParts.map((p) => p.text).join("\n") }],
      });
    }
  }

  return {
    instructions: instructionsParts.length > 0 ? instructionsParts.join("\n\n") : undefined,
    input,
  };
}

function buildOpenAiMessages(messages: LlmChatMessage[]): Array<Record<string, unknown>> {
  const out: Array<Record<string, unknown>> = [];

  for (const msg of messages) {
    const toolResults = msg.parts.filter(
      (p): p is Extract<LlmChatMessage["parts"][number], { type: "tool_result" }> =>
        p.type === "tool_result",
    );
    if (toolResults.length > 0) {
      const toolImages: Array<{ mimeType: string; dataBase64: string }> = [];
      for (const tr of toolResults) {
        out.push({
          role: "tool",
          tool_call_id: tr.toolResult.toolCallId,
          content: tr.toolResult.content,
        });
        if (tr.toolResult.images && tr.toolResult.images.length > 0) {
          toolImages.push(...tr.toolResult.images);
        }
      }
      // OpenAI-compatible Chat Completions servers (Ollama, LM Studio, OpenRouter, vLLM) require
      // string content in `role: "tool"` messages; deliver tool-captured images immediately in a
      // follow-up multimodal user turn so every VLM server can see them cleanly.
      if (toolImages.length > 0) {
        out.push({
          role: "user",
          content: [
            { type: "text", text: "Rendered PDF page image(s) returned by the tool call above:" },
            ...toolImages.map((img) => ({
              type: "image_url",
              image_url: { url: `data:${img.mimeType};base64,${img.dataBase64}` },
            })),
          ],
        });
      }
      continue;
    }

    const toolCalls = msg.parts.filter(
      (p): p is Extract<LlmChatMessage["parts"][number], { type: "tool_call" }> =>
        p.type === "tool_call",
    );
    const textParts = msg.parts.filter(
      (p): p is { type: "text"; text: string } => p.type === "text",
    );
    const imageParts = msg.parts.filter(
      (p): p is { type: "image"; mimeType: string; dataBase64: string } => p.type === "image",
    );

    if (msg.role === "assistant" && toolCalls.length > 0) {
      const text = textParts.map((p) => p.text).join("\n");
      const chatReasoning = msg.parts.find(
        (p): p is Extract<LlmChatMessage["parts"][number], { type: "openai_chat_reasoning" }> =>
          p.type === "openai_chat_reasoning",
      );
      const assistantMsg: Record<string, unknown> = {
        role: "assistant",
        content: text || null,
        tool_calls: toolCalls.map((tc) => ({
          id: tc.toolCall.id,
          type: "function",
          function: {
            name: tc.toolCall.name,
            arguments: tc.toolCall.argumentsJson || JSON.stringify(tc.toolCall.parsedArguments),
          },
        })),
      };
      if (chatReasoning?.reasoningContent !== undefined) {
        assistantMsg.reasoning_content = chatReasoning.reasoningContent;
      } else if (chatReasoning?.reasoning !== undefined) {
        assistantMsg.reasoning = chatReasoning.reasoning;
      }
      if (chatReasoning?.reasoningDetails && chatReasoning.reasoningDetails.length > 0) {
        assistantMsg.reasoning_details = chatReasoning.reasoningDetails;
      }
      out.push(assistantMsg);
      continue;
    }

    const pdfParts = msg.parts.filter(
      (p): p is Extract<LlmChatMessage["parts"][number], { type: "pdf_document" }> =>
        p.type === "pdf_document",
    );

    if (msg.role === "assistant") {
      // OpenAI-compatible Chat Completions endpoints forbid `image_url` / `file` blocks in assistant turns.
      const textChunks = textParts.map((p) => p.text).filter(Boolean);
      if (imageParts.length > 0) {
        textChunks.push(imageParts.length === 1 ? "[Generated image]" : `[Generated ${imageParts.length} images]`);
      }
      out.push({
        role: "assistant",
        content: textChunks.join("\n"),
      });
    } else if (imageParts.length === 0 && pdfParts.length === 0) {
      out.push({
        role: msg.role,
        content: textParts.map((p) => p.text).join("\n"),
      });
    } else {
      const multiParts: Array<Record<string, unknown>> = [];
      for (const part of msg.parts) {
        if (part.type === "text") {
          multiParts.push({ type: "text", text: part.text });
        } else if (part.type === "image") {
          const rasterMime = normalizeRasterImageMime(part.mimeType);
          if (rasterMime) {
            multiParts.push({
              type: "image_url",
              image_url: { url: `data:${rasterMime};base64,${part.dataBase64}` },
            });
          } else {
            multiParts.push({ type: "text", text: `[Attached image (${part.mimeType})]` });
          }
        } else if (part.type === "pdf_document") {
          if (part.fileId) {
            multiParts.push({ type: "file", file: { file_id: part.fileId } });
          } else if (part.dataBase64) {
            multiParts.push({
              type: "file",
              file: {
                filename: part.filename,
                file_data: `data:application/pdf;base64,${part.dataBase64}`,
              },
            });
          }
        }
      }
      out.push({
        role: msg.role,
        content: multiParts,
      });
    }
  }

  return out;
}

function buildAnthropicMessages(
  messages: LlmChatMessage[],
  enablePromptCaching?: boolean,
): {
  systemBlocks: Array<{ text: string; cacheControl?: boolean }>;
  messages: Array<Record<string, unknown>>;
  usesFilesApi: boolean;
} {
  const systemBlocks: Array<{ text: string; cacheControl?: boolean }> = [];
  const chatMessages: Array<Record<string, unknown>> = [];
  let usesFilesApi = false;
  const allowBlockCacheControl = enablePromptCaching !== false;

  for (const msg of messages) {
    if (msg.role === "system") {
      for (const part of msg.parts) {
        if (part.type === "text" && part.text.trim()) {
          systemBlocks.push({
            text: part.text.trim(),
            cacheControl: part.cacheControl,
          });
        }
      }
      continue;
    }

    const contentBlocks: Array<Record<string, unknown>> = [];
    for (const part of msg.parts) {
      if (part.type === "raw_anthropic_block") {
        const cloned = { ...part.block };
        if (!allowBlockCacheControl && "cache_control" in cloned) {
          delete cloned.cache_control;
        }
        contentBlocks.push(cloned);
      } else if (part.type === "thinking") {
        contentBlocks.push({
          type: "thinking",
          thinking: part.thinking,
          signature: part.signature,
        });
      } else if (part.type === "text") {
        if (part.text.length > 0) {
          contentBlocks.push({ type: "text", text: part.text });
        }
      } else if (part.type === "image") {
        if (msg.role === "assistant") {
          // Anthropic Messages API forbids `image` blocks inside `assistant` turns (HTTP 400).
          contentBlocks.push({ type: "text", text: "[Generated image]" });
        } else {
          const rasterMime = normalizeRasterImageMime(part.mimeType);
          if (rasterMime) {
            contentBlocks.push({
              type: "image",
              source: {
                type: "base64",
                media_type: rasterMime,
                data: part.dataBase64,
              },
            });
          } else {
            contentBlocks.push({ type: "text", text: `[Attached image (${part.mimeType})]` });
          }
        }
      } else if (part.type === "pdf_document") {
        if (msg.role === "assistant") {
          contentBlocks.push({
            type: "text",
            text: `[Attached PDF: ${part.title || part.filename || "document.pdf"}]`,
          });
        } else if (part.fileId) {
          usesFilesApi = true;
          contentBlocks.push({
            type: "document",
            source: {
              type: "file",
              file_id: part.fileId,
            },
            ...(part.title ? { title: part.title } : {}),
            ...(allowBlockCacheControl && part.cacheControl
              ? { cache_control: { type: "ephemeral" } }
              : {}),
          });
        } else if (part.dataBase64) {
          contentBlocks.push({
            type: "document",
            source: {
              type: "base64",
              media_type: "application/pdf",
              data: part.dataBase64,
            },
            ...(part.title ? { title: part.title } : {}),
            ...(allowBlockCacheControl && part.cacheControl
              ? { cache_control: { type: "ephemeral" } }
              : {}),
          });
        }
      } else if (part.type === "sandbox_file") {
        if (msg.role === "user" && part.fileId) {
          usesFilesApi = true;
          contentBlocks.push({
            type: "container_upload",
            file_id: part.fileId,
          });
        }
      } else if (part.type === "tool_call") {
        contentBlocks.push({
          type: "tool_use",
          id: part.toolCall.id,
          name: part.toolCall.name,
          input: part.toolCall.parsedArguments,
        });
      } else if (part.type === "tool_result") {
        if (part.toolResult.images && part.toolResult.images.length > 0) {
          contentBlocks.push({
            type: "tool_result",
            tool_use_id: part.toolResult.toolCallId,
            content: [
              { type: "text", text: part.toolResult.content },
              ...part.toolResult.images.map((img) => ({
                type: "image",
                source: {
                  type: "base64",
                  media_type: img.mimeType,
                  data: img.dataBase64,
                },
              })),
            ],
            ...(part.toolResult.isError ? { is_error: true } : {}),
          });
        } else {
          contentBlocks.push({
            type: "tool_result",
            tool_use_id: part.toolResult.toolCallId,
            content: part.toolResult.content,
            ...(part.toolResult.isError ? { is_error: true } : {}),
          });
        }
      }
    }

    if (contentBlocks.length > 0) {
      // Cross-provider safety: Anthropic requires the first message to use role "user"
      // (e.g. when continuing a conversation compacted natively on OpenAI).
      if (chatMessages.length === 0 && msg.role === "assistant") {
        const textOnly = contentBlocks
          .filter((b) => b.type === "text" && typeof b.text === "string")
          .map((b) => String(b.text))
          .join("\n")
          .trim();
        if (textOnly) {
          chatMessages.push({
            role: "user",
            content: [{ type: "text", text: `[Compacted conversation summary from earlier turns]\n${textOnly}` }],
          });
          chatMessages.push({
            role: "assistant",
            content: [{ type: "text", text: "Understood. Continuing from the compacted context." }],
          });
        }
      } else {
        const prev = chatMessages[chatMessages.length - 1];
        if (prev && prev.role === msg.role && Array.isArray(prev.content)) {
          prev.content = [...prev.content, ...contentBlocks];
        } else {
          chatMessages.push({ role: msg.role, content: contentBlocks });
        }
      }
    }
  }

  return {
    systemBlocks,
    messages: chatMessages,
    usesFilesApi,
  };
}

function isCacheableAnthropicContentBlock(block: Record<string, unknown>): boolean {
  const blockType = typeof block.type === "string" ? block.type : "";
  if (blockType === "thinking" || blockType === "redacted_thinking") {
    return false;
  }
  if (blockType === "text") {
    return typeof block.text === "string" && block.text.length > 0;
  }
  return (
    blockType === "image" ||
    blockType === "document" ||
    blockType === "tool_use" ||
    blockType === "tool_result"
  );
}

/**
 * Builds the single unified Gemini Tool object combining native Gemini server tools
 * (`googleSearch`, `urlContext`, `codeExecution`) and client `functionDeclarations`.
 * Shared by `buildGeminiPayload` and explicit `CachedContent` creation so cache keys stay aligned.
 */
export function buildGeminiUnifiedTool(
  tools?: ToolDefinition[],
  nativeServerTools: NativeServerToolKind[] = [],
): Record<string, unknown> | null {
  const hasNativeGoogleSearch = nativeServerTools.includes("google_search");
  const reservedNames = hasNativeGoogleSearch ? new Set(["web_search"]) : undefined;
  const filteredClientTools = sanitizeToolDefinitions(tools, reservedNames);

  const unifiedTool: Record<string, unknown> = {};
  if (hasNativeGoogleSearch) {
    unifiedTool.googleSearch = {};
  }
  if (nativeServerTools.includes("url_context")) {
    unifiedTool.urlContext = {};
  }
  if (nativeServerTools.includes("code_execution")) {
    unifiedTool.codeExecution = {};
  }
  if (filteredClientTools.length > 0) {
    unifiedTool.functionDeclarations = filteredClientTools.map((tool) => ({
      name: tool.name,
      description: tool.description,
      parametersJsonSchema: tool.parameters,
    }));
  }
  return Object.keys(unifiedTool).length > 0 ? unifiedTool : null;
}

function buildGeminiPayload(
  messages: LlmChatMessage[],
  caps: ModelCapabilities,
  reasoningEffort: ReasoningEffort | undefined,
  tools?: ToolDefinition[],
  maxOutputTokens?: number,
  nativeServerTools: NativeServerToolKind[] = [],
  disableToolCalls = false,
  geminiCachedContent?: string,
  temperature?: number,
  topP?: number,
): Record<string, unknown> {
  const systemParts: Array<{ text: string }> = [];
  const dynamicSystemParts: Array<{ text: string }> = [];
  const contents: Array<{ role: "user" | "model"; parts: Array<Record<string, unknown>> }> = [];
  const usingExplicitCache = Boolean(geminiCachedContent && geminiCachedContent.trim());

  for (const msg of messages) {
    if (msg.role === "system") {
      for (const part of msg.parts) {
        if (part.type === "text" && part.text.trim()) {
          systemParts.push({ text: part.text });
          if (usingExplicitCache && part.cacheControl !== true) {
            dynamicSystemParts.push({ text: part.text });
          }
        }
      }
      continue;
    }

    const parts: Array<Record<string, unknown>> = [];
    const deferredToolResultImages: Array<Record<string, unknown>> = [];
    for (const part of msg.parts) {
      if (part.type === "raw_gemini_part") {
        parts.push(part.part);
      } else if (part.type === "text") {
        if (part.text.length > 0) {
          parts.push({ text: part.text });
        }
      } else if (part.type === "image") {
        if (msg.role === "assistant") {
          // Avoid unsigned synthetic `inlineData` blocks inside `model` turns across follow-up chats.
          parts.push({ text: "[Generated image]" });
        } else {
          const rasterMime = normalizeRasterImageMime(part.mimeType);
          if (rasterMime) {
            parts.push({
              inlineData: {
                mimeType: rasterMime,
                data: part.dataBase64,
              },
            });
          } else {
            parts.push({ text: `[Attached image (${part.mimeType})]` });
          }
        }
      } else if (part.type === "pdf_document") {
        // When an explicit Gemini CachedContent already holds the active paper PDF, omit
        // duplicate cached PDF parts from live `contents` while keeping uncached external PDFs.
        if (usingExplicitCache && part.cacheControl === true) {
          continue;
        }
        if (part.fileUri) {
          parts.push({
            fileData: {
              mimeType: "application/pdf",
              fileUri: part.fileUri,
            },
          });
        } else if (part.dataBase64) {
          parts.push({
            inlineData: {
              mimeType: "application/pdf",
              data: part.dataBase64,
            },
          });
        }
      } else if (part.type === "tool_call") {
        const functionCall: Record<string, unknown> = {
          name: part.toolCall.name,
          args: part.toolCall.parsedArguments,
        };
        if (part.toolCall.id && !part.toolCall.id.startsWith("gemini-call-")) {
          functionCall.id = part.toolCall.id;
        }
        parts.push({
          functionCall,
          ...(part.toolCall.thoughtSignature
            ? { thoughtSignature: part.toolCall.thoughtSignature }
            : {}),
        });
      } else if (part.type === "tool_result") {
        const functionResponse: Record<string, unknown> = {
          name: part.toolResult.name,
          response: {
            result: part.toolResult.content,
            ...(part.toolResult.isError ? { error: true } : {}),
          },
        };
        if (part.toolResult.toolCallId && !part.toolResult.toolCallId.startsWith("gemini-call-")) {
          functionResponse.id = part.toolResult.toolCallId;
        }
        if (part.toolResult.images && part.toolResult.images.length > 0) {
          const validInlineImages: Array<Record<string, unknown>> = [];
          for (const img of part.toolResult.images) {
            const rasterMime = normalizeRasterImageMime(img.mimeType);
            if (rasterMime) {
              validInlineImages.push({
                inlineData: {
                  mimeType: rasterMime,
                  data: img.dataBase64,
                },
              });
            }
          }
          // Gemini 3+ (`gemini-3-*` / thinkingLevel models) supports multimodal `functionResponse.parts`;
          // for older Gemini models emit all `functionResponse` parts first, then trailing `inlineData` parts
          // so parallel tool calls never interleave images between `functionResponse` entries.
          if (validInlineImages.length > 0) {
            if (caps.thinkingStrategy === "gemini-level") {
              functionResponse.parts = validInlineImages;
            } else {
              deferredToolResultImages.push(...validInlineImages);
            }
          }
        }
        parts.push({ functionResponse });
      }
    }
    if (deferredToolResultImages.length > 0) {
      parts.push(...deferredToolResultImages);
    }

    if (parts.length > 0) {
      // Cross-provider safety: ensure Gemini history starts with a "user" turn
      if (contents.length === 0 && msg.role === "assistant") {
        const textOnly = parts
          .filter((p) => typeof p.text === "string")
          .map((p) => String(p.text))
          .join("\n")
          .trim();
        if (textOnly) {
          contents.push({
            role: "user",
            parts: [{ text: `[Compacted conversation summary from earlier turns]\n${textOnly}` }],
          });
          contents.push({
            role: "model",
            parts: [{ text: "Understood. Continuing from the compacted context." }],
          });
        }
      } else {
        const geminiRole: "user" | "model" = msg.role === "assistant" ? "model" : "user";
        const prev = contents[contents.length - 1];
        if (prev && prev.role === geminiRole) {
          prev.parts = [...prev.parts, ...parts];
        } else {
          contents.push({
            role: geminiRole,
            parts,
          });
        }
      }
    }
  }

  // When using Gemini explicit `cachedContent`, `systemInstruction` is locked inside the cache,
  // so deliver any per-turn volatile context (page position, quotes, mentions) on the latest user turn.
  if (usingExplicitCache && dynamicSystemParts.length > 0) {
    const dynamicText = dynamicSystemParts.map((p) => p.text).join("\n\n");
    let lastUserIdx = -1;
    for (let i = contents.length - 1; i >= 0; i -= 1) {
      if (contents[i]?.role === "user") {
        lastUserIdx = i;
        break;
      }
    }
    if (lastUserIdx >= 0) {
      contents[lastUserIdx] = {
        ...contents[lastUserIdx]!,
        parts: [{ text: `[Turn Context]\n${dynamicText}` }, ...contents[lastUserIdx]!.parts],
      };
    } else {
      contents.push({
        role: "user",
        parts: [{ text: `[Turn Context]\n${dynamicText}` }],
      });
    }
  }

  const generationConfig: Record<string, unknown> = {};
  if (maxOutputTokens) {
    generationConfig.maxOutputTokens = maxOutputTokens;
  }
  if (typeof temperature === "number") {
    generationConfig.temperature = temperature;
  }
  if (typeof topP === "number") {
    generationConfig.topP = topP;
  }
  if (caps.supportsImageOutput) {
    generationConfig.responseModalities = ["TEXT", "IMAGE"];
  }

  if (reasoningEffort && caps.thinkingStrategy === "gemini-level") {
    if (reasoningEffort === "off") {
      generationConfig.thinkingConfig = {
        thinkingBudget: 0,
      };
    } else {
      const level =
        reasoningEffort === "xhigh" || reasoningEffort === "max" ? "high" : reasoningEffort;
      generationConfig.thinkingConfig = {
        thinkingLevel: level,
        includeThoughts: true,
      };
    }
  } else if (reasoningEffort && caps.thinkingStrategy === "gemini-budget") {
    const budget = GEMINI_BUDGET_MAP[reasoningEffort];
    generationConfig.thinkingConfig =
      budget === 0 ? { thinkingBudget: 0 } : { thinkingBudget: budget, includeThoughts: true };
  }

  const body: Record<string, unknown> = { contents };
  if (usingExplicitCache && geminiCachedContent) {
    body.cachedContent = geminiCachedContent.trim();
  } else if (systemParts.length > 0) {
    body.systemInstruction = { parts: systemParts };
  }
  if (Object.keys(generationConfig).length > 0) {
    body.generationConfig = generationConfig;
  }

  if (!usingExplicitCache) {
    const unifiedTool = buildGeminiUnifiedTool(tools, nativeServerTools);
    if (unifiedTool) {
      body.tools = [unifiedTool];
    }
    const hasClientDecls = Boolean(
      unifiedTool && Array.isArray(unifiedTool.functionDeclarations) && unifiedTool.functionDeclarations.length > 0,
    );
    if (disableToolCalls && hasClientDecls) {
      body.toolConfig = {
        functionCallingConfig: {
          mode: "NONE",
        },
      };
    }
  }
  return body;
}

export function buildProviderRequest(options: {
  profile: ProviderProfile;
  apiKey: string;
  messages: LlmChatMessage[];
  stream: boolean;
  reasoningEffort?: ReasoningEffort;
  includeReasoningSummary?: boolean;
  /** When true on OpenAI Responses API (`store: false`), requests `include: ["reasoning.encrypted_content"]` for lossless multi-turn tool continuation. */
  includeEncryptedReasoning?: boolean;
  /** When true on OpenAI Responses API with `code_interpreter`, requests `include: ["code_interpreter_call.outputs"]` so stdout logs and inline plots are returned. */
  includeCodeInterpreterOutputs?: boolean;
  tools?: ToolDefinition[];
  enableNativeTools?: boolean;
  disabledNativeTools?: ReadonlySet<NativeServerToolKind>;
  /** When true, keeps tool definitions in requests for multi-turn tool-history validation while forbidding further tool calls (`tool_choice: none` / `mode: NONE`). */
  disableToolCalls?: boolean;
  /** Enables provider-native prompt caching (Anthropic `cache_control`, OpenAI `prompt_cache_key`, Gemini `cachedContent`, FR-10.1–10.3). When `false`, strips all cache markers. */
  enablePromptCaching?: boolean;
  /** Optional opaque, secret-free session routing key for OpenAI Responses `prompt_cache_key` (FR-10.2). */
  promptCacheKey?: string;
  /** Optional explicit Gemini `cachedContents/{id}` resource name (FR-10.3). */
  geminiCachedContent?: string;
  /** Optional OpenAI Files API `file_id`s mounted directly into `code_interpreter.container.file_ids` (FR-14.1). */
  openAiContainerFileIds?: string[];
  /** Optional per-turn sampling override layered on top of profile sampling defaults (FR-50.1). */
  sampling?: SamplingParameters;
  /** Sampling fields stripped after an upstream HTTP 400 rejection for transparent auto-retry (FR-50.1). */
  disabledSamplingFields?: ReadonlySet<SamplingFieldName>;
  maxOutputTokens?: number;
}): BuiltProviderRequest {
  const {
    profile,
    apiKey,
    messages,
    stream,
    reasoningEffort,
    includeReasoningSummary = stream,
    includeEncryptedReasoning = true,
    includeCodeInterpreterOutputs = true,
    tools,
    enableNativeTools = false,
    disabledNativeTools,
    disableToolCalls = false,
    enablePromptCaching,
    promptCacheKey,
    geminiCachedContent,
    openAiContainerFileIds,
    sampling,
    disabledSamplingFields,
    maxOutputTokens,
  } = options;
  const apiStyle = resolveApiStyle(profile.category, profile.apiStyle);
  const baseUrl = normalizeBaseUrl(profile.baseUrl, profile.category);
  const caps = resolveModelCapabilities(
    profile.category,
    apiStyle,
    profile.model,
    profile.reasoningEffortsOverride,
    baseUrl,
    profile.capabilitiesOverride,
    lookupModelContextWindow(profile.modelContextWindows, profile.model),
  );
  const effectiveSampling = resolveEffectiveSamplingParams({
    profile,
    capabilities: caps,
    apiStyle,
    reasoningEffort,
    turnSampling: sampling,
    explicitMaxOutputTokens: maxOutputTokens,
    disabledFields: disabledSamplingFields,
  });
  const effectiveMaxOutputTokens = effectiveSampling.maxOutputTokens;
  const activeNativeTools = resolveEffectiveNativeServerTools(
    profile,
    caps,
    enableNativeTools,
    disabledNativeTools,
  );

  if (apiStyle === "claude") {
    const {
      systemBlocks,
      messages: anthropicMessages,
      usesFilesApi,
    } = buildAnthropicMessages(messages, enablePromptCaching);
    const body: Record<string, unknown> = {
      model: profile.model,
      max_tokens: effectiveMaxOutputTokens ?? 8192,
      stream,
      messages: anthropicMessages,
    };
    if (typeof effectiveSampling.temperature === "number") {
      body.temperature = effectiveSampling.temperature;
    }
    if (typeof effectiveSampling.topP === "number") {
      body.top_p = effectiveSampling.topP;
    }

    const claudeServerTools: Array<Record<string, unknown>> = [];
    const reservedToolNames = new Set<string>();
    for (const kind of activeNativeTools) {
      if (kind === "web_search") {
        claudeServerTools.push({
          type: "web_search_20250305",
          name: "web_search",
          max_uses: 5,
        });
        reservedToolNames.add("web_search");
      } else if (kind === "web_fetch") {
        claudeServerTools.push({
          type: "web_fetch_20250910",
          name: "web_fetch",
          max_uses: 5,
        });
        reservedToolNames.add("web_fetch");
      } else if (kind === "code_execution") {
        claudeServerTools.push({
          type: "code_execution_20250825",
          name: "code_execution",
        });
        reservedToolNames.add("code_execution");
      }
    }

    const clientTools = sanitizeToolDefinitions(tools, reservedToolNames).map((tool) => ({
      name: tool.name,
      description: tool.description,
      input_schema: tool.parameters,
    }));
    const combinedClaudeTools: Array<Record<string, unknown>> = [
      ...claudeServerTools,
      ...clientTools,
    ];

    if (enablePromptCaching === true) {
      // Anthropic supports up to 4 ephemeral cache breakpoints across tools -> system -> messages (FR-10.1)
      let remainingBreakpoints = 4;

      // 1. Tools breakpoint (caches full tool schema prefix)
      if (combinedClaudeTools.length > 0 && remainingBreakpoints > 0) {
        const lastIdx = combinedClaudeTools.length - 1;
        combinedClaudeTools[lastIdx] = {
          ...combinedClaudeTools[lastIdx]!,
          cache_control: { type: "ephemeral" },
        };
        remainingBreakpoints -= 1;
      }

      // 2. System prompt breakpoint (caches static system prefix while leaving trailing dynamic turn context uncached)
      if (systemBlocks.length > 0) {
        let targetSystemIdx = -1;
        for (let i = systemBlocks.length - 1; i >= 0; i -= 1) {
          if (systemBlocks[i]?.cacheControl === true) {
            targetSystemIdx = i;
            break;
          }
        }
        if (targetSystemIdx === -1) {
          targetSystemIdx = systemBlocks.length - 1;
        }
        const canMarkSystem = remainingBreakpoints > 0 && targetSystemIdx >= 0;
        if (canMarkSystem) {
          remainingBreakpoints -= 1;
        }
        body.system = systemBlocks.map((blk, idx) => ({
          type: "text",
          text: blk.text,
          ...(canMarkSystem && idx === targetSystemIdx
            ? { cache_control: { type: "ephemeral" } }
            : {}),
        }));
      }

      // 3. Consolidate document block cache breakpoints to at most 1 (the last cached PDF document)
      const docBlockRefs: Array<Record<string, unknown>> = [];
      for (const msg of anthropicMessages) {
        const content = Array.isArray(msg.content)
          ? (msg.content as Array<Record<string, unknown>>)
          : [];
        for (const blk of content) {
          if (blk.type === "document" && blk.cache_control) {
            docBlockRefs.push(blk);
          }
        }
      }
      if (docBlockRefs.length > 0) {
        for (let i = 0; i < docBlockRefs.length; i += 1) {
          const isLast = i === docBlockRefs.length - 1;
          if (!isLast || remainingBreakpoints <= 0) {
            delete docBlockRefs[i]!.cache_control;
          }
        }
        if (remainingBreakpoints > 0) {
          remainingBreakpoints -= 1;
        }
      }

      // 4. Rolling conversation history prefix breakpoint (caches prior turns & tool steps)
      if (remainingBreakpoints > 0 && anthropicMessages.length >= 2) {
        let placed = false;
        for (let mIdx = anthropicMessages.length - 2; mIdx >= 0 && !placed; mIdx -= 1) {
          const content = Array.isArray(anthropicMessages[mIdx]?.content)
            ? (anthropicMessages[mIdx]!.content as Array<Record<string, unknown>>)
            : [];
          for (let bIdx = content.length - 1; bIdx >= 0; bIdx -= 1) {
            const blk = content[bIdx]!;
            if (!isCacheableAnthropicContentBlock(blk)) {
              continue;
            }
            if (!blk.cache_control) {
              blk.cache_control = { type: "ephemeral" };
              remainingBreakpoints -= 1;
            }
            placed = true;
            break;
          }
        }
      }
    } else if (systemBlocks.length > 0) {
      body.system = systemBlocks.map((b) => b.text).join("\n\n");
    }

    if (combinedClaudeTools.length > 0) {
      body.tools = combinedClaudeTools;
      if (disableToolCalls) {
        body.tool_choice = { type: "none" };
      }
    }

    if (reasoningEffort && reasoningEffort !== "off") {
      if (caps.thinkingStrategy === "anthropic-adaptive") {
        const effort = reasoningEffort === "minimal" ? "low" : reasoningEffort;
        body.thinking = { type: "adaptive", display: "summarized" };
        body.output_config = { effort };
        if (!effectiveMaxOutputTokens) {
          body.max_tokens =
            effort === "max" || effort === "xhigh"
              ? 64000
              : effort === "high"
                ? 32000
                : 16000;
        }
      } else if (caps.thinkingStrategy === "anthropic-budget") {
        const budget = ANTHROPIC_BUDGET_MAP[reasoningEffort];
        body.thinking = { type: "enabled", budget_tokens: budget };
        const minMax = budget + 4096;
        if (typeof body.max_tokens === "number" && body.max_tokens < minMax) {
          body.max_tokens = minMax;
        }
      }
    } else if (
      reasoningEffort === "off" &&
      caps.thinkingStrategy === "anthropic-adaptive" &&
      baseUrl.toLowerCase().includes("deepseek.com")
    ) {
      body.thinking = { type: "disabled" };
    }

    const baseHeaders: Record<string, string> = {
      "Content-Type": "application/json",
      "anthropic-version": "2023-06-01",
    };
    if (usesFilesApi) {
      baseHeaders["anthropic-beta"] = ANTHROPIC_FILES_BETA;
    }
    if (apiKey.trim()) {
      baseHeaders["x-api-key"] = apiKey.trim();
    }

    const mergedHeaders = mergeCustomHeaders(baseHeaders, profile.customHeaders);
    if (usesFilesApi && mergedHeaders["anthropic-beta"]) {
      const tokens = mergedHeaders["anthropic-beta"]
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      if (!tokens.includes(ANTHROPIC_FILES_BETA)) {
        tokens.push(ANTHROPIC_FILES_BETA);
        mergedHeaders["anthropic-beta"] = tokens.join(",");
      }
    }

    return {
      url: `${baseUrl}/messages`,
      headers: mergedHeaders,
      body,
    };
  }

  if (apiStyle === "google") {
    const action = stream ? "streamGenerateContent?alt=sse" : "generateContent";
    const encodedModel = encodeURIComponent(profile.model);
    const effectiveGeminiCache =
      enablePromptCaching === false || disableToolCalls ? undefined : geminiCachedContent;
    const body = buildGeminiPayload(
      messages,
      caps,
      reasoningEffort,
      tools,
      effectiveMaxOutputTokens,
      activeNativeTools,
      disableToolCalls,
      effectiveGeminiCache,
      effectiveSampling.temperature,
      effectiveSampling.topP,
    );
    const headers = mergeCustomHeaders(
      {
        "Content-Type": "application/json",
        "x-goog-api-key": apiKey.trim(),
      },
      profile.customHeaders,
    );
    return {
      url: `${baseUrl}/models/${encodedModel}:${action}`,
      headers,
      body,
    };
  }

  // Official OpenAI Series uses OpenAI's official Responses API (`POST https://api.openai.com/v1/responses`),
  // which natively supports GPT-5.4 / GPT-6.2 reasoning + built-in server tools + custom tool calling.
  if (profile.category === "openai") {
    const { instructions, input } = buildOpenAiResponsesInput(messages);
    const body: Record<string, unknown> = {
      model: profile.model,
      input,
      stream,
      store: false,
    };
    if (instructions) {
      body.instructions = instructions;
    }
    if (enablePromptCaching === true && promptCacheKey && promptCacheKey.trim()) {
      body.prompt_cache_key = promptCacheKey.trim().slice(0, 64);
    }

    const openAiServerTools: Array<Record<string, unknown>> = [];
    const hasNativeWebSearch = activeNativeTools.includes("web_search");
    for (const kind of activeNativeTools) {
      if (kind === "web_search") {
        openAiServerTools.push({ type: "web_search" });
      } else if (kind === "code_interpreter") {
        const mountedFileIds = (openAiContainerFileIds ?? [])
          .map((id) => id.trim())
          .filter(Boolean)
          .slice(0, 10);
        openAiServerTools.push({
          type: "code_interpreter",
          container:
            mountedFileIds.length > 0
              ? { type: "auto", file_ids: mountedFileIds }
              : { type: "auto" },
        });
      } else if (kind === "image_generation") {
        openAiServerTools.push({ type: "image_generation" });
      }
    }

    const clientTools = sanitizeToolDefinitions(
      tools,
      hasNativeWebSearch ? new Set(["web_search"]) : undefined,
    ).map((tool) => ({
      type: "function",
      name: tool.name,
      description: tool.description,
      parameters: tool.parameters,
    }));
    const combinedOpenAiTools = [...openAiServerTools, ...clientTools];
    if (combinedOpenAiTools.length > 0) {
      body.tools = combinedOpenAiTools;
      if (disableToolCalls) {
        body.tool_choice = "none";
      }
    }
    if (effectiveMaxOutputTokens) {
      body.max_output_tokens = effectiveMaxOutputTokens;
    }
    if (typeof effectiveSampling.temperature === "number") {
      body.temperature = effectiveSampling.temperature;
    }
    if (typeof effectiveSampling.topP === "number") {
      body.top_p = effectiveSampling.topP;
    }
    const openAiIncludeFields: string[] = [];
    if (reasoningEffort && caps.thinkingStrategy === "openai-effort") {
      const lowerModel = profile.model.toLowerCase();
      const supportsMaxEffort = /^gpt-[6-9]/.test(lowerModel) || /^gpt-5\.[6-9]/.test(lowerModel);
      const supportsNoneEffort = !supportsMaxEffort && /^gpt-5\.[1-5]/.test(lowerModel);
      if (reasoningEffort === "off") {
        if (supportsNoneEffort) {
          body.reasoning = { effort: "none" };
        } else if (/^gpt-5(?:$|[-.])/.test(lowerModel) && !supportsMaxEffort) {
          body.reasoning = { effort: "minimal" };
        }
      } else {
        const mapped =
          reasoningEffort === "max" && !supportsMaxEffort ? "high" : reasoningEffort;
        body.reasoning = includeReasoningSummary
          ? { effort: mapped, summary: "auto" }
          : { effort: mapped };
        if (includeEncryptedReasoning) {
          openAiIncludeFields.push("reasoning.encrypted_content");
        }
      }
    }
    if (includeCodeInterpreterOutputs && activeNativeTools.includes("code_interpreter")) {
      openAiIncludeFields.push("code_interpreter_call.outputs");
    }
    if (openAiIncludeFields.length > 0) {
      body.include = openAiIncludeFields;
    }

    const baseHeaders: Record<string, string> = {
      "Content-Type": "application/json",
    };
    if (apiKey.trim()) {
      baseHeaders.Authorization = `Bearer ${apiKey.trim()}`;
    }

    return {
      url: `${baseUrl}/responses`,
      headers: mergeCustomHeaders(baseHeaders, profile.customHeaders),
      body,
    };
  }

  // OpenAI-compatible wire style ("Others" with OpenAI-style: DeepSeek, OpenRouter, Ollama, LM Studio, etc.)
  const body: Record<string, unknown> = {
    model: profile.model,
    messages: buildOpenAiMessages(messages),
    stream,
  };

  const isLocalHost = /localhost|127\.0\.0\.1/.test(baseUrl);
  if (stream && !isLocalHost) {
    body.stream_options = { include_usage: true };
  }

  const sanitizedCompatTools = sanitizeToolDefinitions(tools);
  if (sanitizedCompatTools.length > 0) {
    body.tools = sanitizedCompatTools.map((tool) => ({
      type: "function",
      function: {
        name: tool.name,
        description: tool.description,
        parameters: tool.parameters,
      },
    }));
    body.tool_choice = disableToolCalls ? "none" : "auto";
  }

  if (effectiveMaxOutputTokens) {
    const usesMaxCompletionTokens =
      !baseUrl.toLowerCase().includes("openrouter") &&
      /^(?:gpt-[5-9]|o[134](?:$|[-.]))/i.test(profile.model) &&
      caps.thinkingStrategy === "openai-effort";
    if (usesMaxCompletionTokens) {
      body.max_completion_tokens = effectiveMaxOutputTokens;
    } else {
      body.max_tokens = effectiveMaxOutputTokens;
    }
  }
  if (typeof effectiveSampling.temperature === "number") {
    body.temperature = effectiveSampling.temperature;
  }
  if (typeof effectiveSampling.topP === "number") {
    body.top_p = effectiveSampling.topP;
  }

  if (reasoningEffort && caps.thinkingStrategy === "openai-effort") {
    const lowerModel = profile.model.toLowerCase();
    const bareModel = lowerModel.includes("/")
      ? lowerModel.slice(lowerModel.lastIndexOf("/") + 1)
      : lowerModel;
    const supportsMaxEffort =
      /^gpt-[6-9]/.test(bareModel) ||
      /^gpt-5\.[6-9]/.test(bareModel) ||
      /^claude-(?:opus|sonnet|fable|mythos)-[5-9]/.test(bareModel) ||
      /^claude-[5-9]/.test(bareModel);
    const supportsNoneEffort =
      !isLocalHost &&
      ((!supportsMaxEffort && /^gpt-5\.[1-5]/.test(bareModel)) ||
        /^(?:gemini-(?:2\.5|[3-9])|qwen-?[3-9]|qwen-?(?:plus|max|flash)|glm-?(?:4\.[5-9]|[5-9])|kimi-?k(?:2\.[5-9]|[3-9])|grok-(?:3-mini|[4-9])|doubao-?seed)/.test(
          bareModel,
        ));
    if (reasoningEffort === "off") {
      if (supportsNoneEffort) {
        body.reasoning_effort = "none";
      } else if (/^gpt-5(?:$|[-.])/.test(bareModel) && !supportsMaxEffort) {
        body.reasoning_effort = "minimal";
      }
    } else {
      const mapped =
        reasoningEffort === "max" && !supportsMaxEffort ? "high" : reasoningEffort;
      body.reasoning_effort = mapped;
    }
  } else if (reasoningEffort && caps.thinkingStrategy === "deepseek-reasoner") {
    const isOfficialDeepSeek = baseUrl.toLowerCase().includes("deepseek.com");
    const lowerModel = profile.model.toLowerCase();
    const isLegacyChatAlias = /(?:^|\/)deepseek-chat(?:$|[-_:])/.test(lowerModel);
    if (reasoningEffort === "off") {
      if (isOfficialDeepSeek) {
        body.reasoning_effort = "none";
        body.thinking = { type: "disabled" };
      } else if (!isLegacyChatAlias) {
        body.reasoning_effort = "none";
      }
    } else {
      const mapped =
        reasoningEffort === "minimal"
          ? "low"
          : reasoningEffort === "xhigh"
            ? "high"
            : reasoningEffort;
      body.reasoning_effort = mapped;
      if (isOfficialDeepSeek) {
        body.thinking = { type: "enabled" };
      }
    }
  } else if (reasoningEffort && caps.thinkingStrategy === "openrouter-reasoning") {
    if (reasoningEffort === "off") {
      body.reasoning = { enabled: false };
    } else {
      const mapped = reasoningEffort === "max" ? "xhigh" : reasoningEffort;
      body.reasoning = { effort: mapped };
    }
  }

  const baseHeaders: Record<string, string> = {
    "Content-Type": "application/json",
  };
  if (apiKey.trim()) {
    baseHeaders.Authorization = `Bearer ${apiKey.trim()}`;
  }
  if (baseUrl.toLowerCase().includes("openrouter")) {
    baseHeaders["HTTP-Referer"] = "https://github.com/lemingshen/Prism";
    baseHeaders["X-Title"] = "Prism for Zotero";
  }

  return {
    url: `${baseUrl}/chat/completions`,
    headers: mergeCustomHeaders(baseHeaders, profile.customHeaders),
    body,
  };
}

export function parseProviderSseEvent(
  apiStyle: ApiWireStyle,
  evt: SseEvent,
): ParsedStreamChunk | null {
  const raw = evt.data.trim();
  if (!raw) {
    return null;
  }
  if (raw === "[DONE]") {
    return { done: true };
  }

  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return null;
  }

  if (apiStyle === "claude") {
    const eventType = String(parsed.type ?? evt.event);
    if (eventType === "message_start") {
      const message = parsed.message as
        | {
            usage?: {
              input_tokens?: number;
              cache_read_input_tokens?: number;
              cache_creation_input_tokens?: number;
            };
          }
        | undefined;
      const u = message?.usage;
      if (!u) return null;
      const uncachedInput = typeof u.input_tokens === "number" ? u.input_tokens : 0;
      const cacheRead =
        typeof u.cache_read_input_tokens === "number" ? u.cache_read_input_tokens : 0;
      const cacheWrite =
        typeof u.cache_creation_input_tokens === "number" ? u.cache_creation_input_tokens : 0;
      const totalInput = uncachedInput + cacheRead + cacheWrite;
      if (
        typeof u.input_tokens !== "number" &&
        cacheRead === 0 &&
        cacheWrite === 0
      ) {
        return null;
      }
      return {
        usage: {
          inputTokens: totalInput,
          ...(cacheRead > 0 ? { cacheReadTokens: cacheRead } : {}),
          ...(cacheWrite > 0 ? { cacheWriteTokens: cacheWrite } : {}),
        },
      };
    }
    if (eventType === "content_block_start") {
      const idx = typeof parsed.index === "number" ? parsed.index : 0;
      const rawBlock = parsed.content_block as Record<string, unknown> | undefined;
      const anthropicBlockStart =
        rawBlock && typeof rawBlock === "object"
          ? { index: idx, block: { ...rawBlock } }
          : undefined;
      const block = rawBlock as
        | {
            type?: string;
            id?: string;
            name?: string;
            tool_use_id?: string;
            input?: Record<string, unknown>;
            content?: unknown;
          }
        | undefined;
      if (block?.type === "thinking") {
        return {
          reasoningStarted: true,
          reasoningBlockIndex: idx,
          anthropicBlockStart,
        };
      }
      if (block?.type === "tool_use" && block.name) {
        return {
          toolCallDeltas: [
            {
              index: idx,
              id: block.id || `claude-tool-${idx}`,
              name: block.name,
            },
          ],
          anthropicBlockStart,
        };
      }
      if (block?.type === "server_tool_use") {
        const label = formatClaudeServerToolLabel(block.name);
        const query =
          typeof block.input?.query === "string"
            ? block.input.query.trim()
            : typeof block.input?.url === "string"
              ? block.input.url.trim()
              : typeof block.input?.command === "string"
                ? block.input.command.trim()
                : typeof block.input?.code === "string"
                  ? block.input.code.trim()
                  : undefined;
        const rawCode =
          typeof block.input?.command === "string" && block.input.command.trim()
            ? block.input.command
            : typeof block.input?.code === "string" && block.input.code.trim()
              ? block.input.code
              : undefined;
        const isCodeTool = label === "Code Execution";
        const codeExecution: CodeExecutionDetail | undefined =
          isCodeTool && rawCode
            ? {
                language: String(block.name ?? "").toLowerCase().includes("bash")
                  ? "bash"
                  : "python",
                code: rawCode.slice(0, 24_000),
              }
            : undefined;
        return {
          serverToolBlockIndex: idx,
          serverToolActivities: [
            {
              id: block.id || `claude-srv-${idx}`,
              name: label,
              status: "running",
              ...(query ? { summary: query.slice(0, 140) } : {}),
              ...(codeExecution ? { codeExecution } : {}),
            },
          ],
          anthropicBlockStart,
        };
      }
      if (
        typeof block?.type === "string" &&
        (block.type.endsWith("_tool_result") || block.type === "server_tool_result")
      ) {
        const label = formatClaudeServerToolLabel(block.type.replace(/_tool_result$/, ""));
        const activityId = block.tool_use_id || `claude-srv-${idx}`;
        const webSources: ProviderWebSource[] = [];
        let isError = false;
        let summary: string | undefined;
        let codeExecution: CodeExecutionDetail | undefined;

        if (Array.isArray(block.content)) {
          for (const entry of block.content) {
            if (!entry || typeof entry !== "object") continue;
            const rec = entry as { type?: string; url?: string; title?: string };
            if (typeof rec.type === "string" && rec.type.endsWith("_error")) {
              isError = true;
            }
            const src = normalizeWebSource(rec.url, rec.title);
            if (src) webSources.push(src);
          }
          if (webSources.length > 0) {
            summary = `${webSources.length} source${webSources.length === 1 ? "" : "s"}`;
          }
        } else if (block.content && typeof block.content === "object") {
          const rec = block.content as {
            type?: string;
            url?: string;
            error_code?: string;
            stdout?: string;
            stderr?: string;
            return_code?: number;
            content?: { title?: string } | string;
          };
          if (
            (typeof rec.type === "string" && rec.type.endsWith("_error")) ||
            Boolean(rec.error_code) ||
            (typeof rec.return_code === "number" && rec.return_code !== 0)
          ) {
            isError = true;
          }
          const src = normalizeWebSource(
            rec.url,
            rec.content && typeof rec.content === "object" ? rec.content.title : undefined,
          );
          if (src) {
            webSources.push(src);
            summary = src.title;
          } else if (typeof rec.stdout === "string" && rec.stdout.trim()) {
            summary = rec.stdout.trim().slice(0, 120);
          } else if (typeof rec.stderr === "string" && rec.stderr.trim()) {
            summary = rec.stderr.trim().slice(0, 120);
          }
          if (label === "Code Execution") {
            const stdoutStr =
              typeof rec.stdout === "string" && rec.stdout.trim()
                ? rec.stdout.slice(0, 24_000)
                : typeof rec.content === "string" && rec.content.trim()
                  ? rec.content.slice(0, 24_000)
                  : undefined;
            const stderrStr =
              typeof rec.stderr === "string" && rec.stderr.trim()
                ? rec.stderr.slice(0, 12_000)
                : rec.error_code
                  ? String(rec.error_code)
                  : undefined;
            if (stdoutStr || stderrStr || typeof rec.return_code === "number") {
              codeExecution = {
                ...(stdoutStr ? { stdout: stdoutStr } : {}),
                ...(stderrStr ? { stderr: stderrStr } : {}),
                ...(typeof rec.return_code === "number" ? { exitCode: rec.return_code } : {}),
              };
            }
          }
        }

        const generatedFiles = extractClaudeCodeExecutionFiles(block.content);
        if (!summary && generatedFiles.length > 0) {
          summary = `${generatedFiles.length} output file${generatedFiles.length === 1 ? "" : "s"}`;
        }

        return {
          serverToolActivities: [
            {
              id: activityId,
              name: label,
              status: isError ? "error" : "done",
              ...(summary ? { summary } : {}),
              ...(codeExecution ? { codeExecution } : {}),
            },
          ],
          ...(webSources.length > 0 ? { webSources } : {}),
          ...(generatedFiles.length > 0 ? { generatedFiles } : {}),
          anthropicBlockStart,
        };
      }
      return anthropicBlockStart ? { anthropicBlockStart } : null;
    }
    if (eventType === "content_block_delta") {
      const idx = typeof parsed.index === "number" ? parsed.index : 0;
      const rawDelta = parsed.delta as Record<string, unknown> | undefined;
      const anthropicBlockDelta =
        rawDelta && typeof rawDelta === "object"
          ? { index: idx, delta: { ...rawDelta } }
          : undefined;
      const delta = rawDelta as
        | {
            type?: string;
            text?: string;
            thinking?: string;
            signature?: string;
            partial_json?: string;
            citation?: { url?: string; title?: string };
          }
        | undefined;
      if (delta?.type === "thinking_delta" && typeof delta.thinking === "string") {
        return { reasoningDelta: delta.thinking, reasoningBlockIndex: idx, anthropicBlockDelta };
      }
      if (delta?.type === "signature_delta" && typeof delta.signature === "string") {
        return {
          reasoningSignatureDelta: delta.signature,
          reasoningBlockIndex: idx,
          anthropicBlockDelta,
        };
      }
      if (delta?.type === "text_delta" && typeof delta.text === "string") {
        return { textDelta: delta.text, anthropicBlockDelta };
      }
      if (delta?.type === "citations_delta" && delta.citation) {
        const src = normalizeWebSource(delta.citation.url, delta.citation.title, true);
        return src
          ? {
              webSources: [src],
              webGroundingSpans: [{ endIndex: -1, sources: [src] }],
              anthropicBlockDelta,
            }
          : anthropicBlockDelta
            ? { anthropicBlockDelta }
            : null;
      }
      if (delta?.type === "input_json_delta" && typeof delta.partial_json === "string") {
        return {
          toolCallDeltas: [{ index: idx, argumentsDelta: delta.partial_json }],
          anthropicBlockDelta,
        };
      }
      return anthropicBlockDelta ? { anthropicBlockDelta } : null;
    }
    if (eventType === "content_block_stop") {
      const idx = typeof parsed.index === "number" ? parsed.index : 0;
      return { stoppedBlockIndex: idx };
    }
    if (eventType === "message_delta") {
      const delta = parsed.delta as { stop_reason?: string } | undefined;
      const stopReason =
        typeof delta?.stop_reason === "string" && delta.stop_reason.trim().length > 0
          ? delta.stop_reason.trim()
          : undefined;
      const usage = parsed.usage as
        | {
            input_tokens?: number;
            output_tokens?: number;
            cache_read_input_tokens?: number;
            cache_creation_input_tokens?: number;
          }
        | undefined;
      const hasOutputTokens = typeof usage?.output_tokens === "number";
      const hasCacheOrInput =
        typeof usage?.input_tokens === "number" ||
        typeof usage?.cache_read_input_tokens === "number" ||
        typeof usage?.cache_creation_input_tokens === "number";
      if (!stopReason && !hasOutputTokens && !hasCacheOrInput) {
        return null;
      }
      const usagePatch: Partial<TokenUsage> = {};
      if (hasOutputTokens && typeof usage?.output_tokens === "number") {
        usagePatch.outputTokens = usage.output_tokens;
      }
      if (hasCacheOrInput) {
        const uncached = typeof usage?.input_tokens === "number" ? usage.input_tokens : 0;
        const cacheRead =
          typeof usage?.cache_read_input_tokens === "number" ? usage.cache_read_input_tokens : 0;
        const cacheWrite =
          typeof usage?.cache_creation_input_tokens === "number"
            ? usage.cache_creation_input_tokens
            : 0;
        usagePatch.inputTokens = uncached + cacheRead + cacheWrite;
        if (cacheRead > 0) usagePatch.cacheReadTokens = cacheRead;
        if (cacheWrite > 0) usagePatch.cacheWriteTokens = cacheWrite;
      }
      return {
        ...(stopReason ? { stopReason } : {}),
        ...(Object.keys(usagePatch).length > 0 ? { usage: usagePatch } : {}),
      };
    }
    if (eventType === "error") {
      const errObj = parsed.error as { message?: string; type?: string } | undefined;
      const errType = typeof errObj?.type === "string" ? errObj.type.trim() : "";
      const errMsg = typeof errObj?.message === "string" ? errObj.message.trim() : "";
      const combined =
        errType && errMsg && !errMsg.toLowerCase().includes(errType.toLowerCase())
          ? `[${errType}] ${errMsg}`
          : errMsg || errType || "Anthropic upstream stream error.";
      return {
        streamError: combined,
      };
    }
    if (eventType === "message_stop") {
      return { done: true };
    }
    return null;
  }

  if (apiStyle === "google") {
    const out: ParsedStreamChunk = {};
    const candidates = parsed.candidates as
      | Array<{
          content?: {
            parts?: Array<{
              text?: string;
              thought?: boolean;
              thoughtSignature?: string;
              inlineData?: { mimeType?: string; data?: string };
              functionCall?: { id?: string; name?: string; args?: Record<string, unknown> };
              executableCode?: { id?: string; language?: string; code?: string };
              codeExecutionResult?: { id?: string; outcome?: string; output?: string };
            }>;
          };
          groundingMetadata?: {
            webSearchQueries?: string[];
            groundingChunks?: Array<{
              web?: { uri?: string; title?: string };
            }>;
            groundingSupports?: Array<{
              segment?: { startIndex?: number; endIndex?: number; text?: string };
              groundingChunkIndices?: number[];
            }>;
          };
          urlContextMetadata?: {
            urlMetadata?: Array<{
              retrievedUrl?: string;
              urlRetrievalStatus?: string;
            }>;
          };
          finishReason?: string;
        }>
      | undefined;

    const firstCandidate = candidates?.[0];
    const promptFeedback = parsed.promptFeedback as
      | { blockReason?: string; blockReasonMessage?: string }
      | undefined;
    if (
      !firstCandidate &&
      typeof promptFeedback?.blockReason === "string" &&
      promptFeedback.blockReason.trim() &&
      promptFeedback.blockReason !== "BLOCK_REASON_UNSPECIFIED"
    ) {
      const msg = promptFeedback.blockReasonMessage?.trim();
      return {
        streamError: msg
          ? `Google Gemini blocked this request (${promptFeedback.blockReason.trim()}): ${msg}`
          : `Google Gemini blocked this request (${promptFeedback.blockReason.trim()}).`,
      };
    }
    if (typeof firstCandidate?.finishReason === "string" && firstCandidate.finishReason.trim()) {
      out.stopReason = firstCandidate.finishReason.trim();
    }
    const parts = firstCandidate?.content?.parts ?? [];
    const serverToolActivities: ToolActivityRecord[] = [];
    const webSources: ProviderWebSource[] = [];
    const webGroundingSpans: ProviderWebGroundingSpan[] = [];
    const geminiRawParts: Array<Record<string, unknown>> = [];

    for (const part of parts) {
      if (part && typeof part === "object") {
        geminiRawParts.push({ ...(part as Record<string, unknown>) });
      }
      if (part.functionCall?.name) {
        const args = part.functionCall.args ?? {};
        const call: ToolCall = {
          id:
            part.functionCall.id ||
            `gemini-call-${Date.now().toString(36)}-${(geminiSyntheticCallSeq += 1)}`,
          name: part.functionCall.name,
          argumentsJson: JSON.stringify(args),
          parsedArguments: args,
          ...(part.thoughtSignature ? { thoughtSignature: part.thoughtSignature } : {}),
        };
        out.completedToolCalls = [...(out.completedToolCalls ?? []), call];
      } else if (part.executableCode) {
        const lang = (part.executableCode.language || "PYTHON").trim();
        const code =
          typeof part.executableCode.code === "string" && part.executableCode.code.trim()
            ? part.executableCode.code.slice(0, 24_000)
            : undefined;
        serverToolActivities.push({
          id: part.executableCode.id || "gemini-code-execution",
          name: "Code Execution",
          status: "running",
          summary: lang || "PYTHON",
          codeExecution: {
            language: (lang || "python").toLowerCase(),
            ...(code ? { code } : {}),
          },
        });
      } else if (part.codeExecutionResult) {
        const isErr = Boolean(
          part.codeExecutionResult.outcome && part.codeExecutionResult.outcome !== "OUTCOME_OK",
        );
        const rawOutput =
          typeof part.codeExecutionResult.output === "string" &&
          part.codeExecutionResult.output.trim()
            ? part.codeExecutionResult.output
            : undefined;
        serverToolActivities.push({
          id: part.codeExecutionResult.id || "gemini-code-execution",
          name: "Code Execution",
          status: isErr ? "error" : "done",
          ...(rawOutput ? { summary: rawOutput.trim().slice(0, 120) } : {}),
          codeExecution: {
            ...(part.codeExecutionResult.outcome
              ? { outcome: part.codeExecutionResult.outcome }
              : {}),
            ...(rawOutput
              ? isErr
                ? { stderr: rawOutput.slice(0, 12_000) }
                : { stdout: rawOutput.slice(0, 24_000) }
              : {}),
          },
        });
      } else if (part.inlineData?.data && part.inlineData.mimeType) {
        const lowerMime = part.inlineData.mimeType.toLowerCase();
        if (lowerMime.startsWith("audio/")) {
          out.audio = {
            mimeType: part.inlineData.mimeType,
            dataBase64: part.inlineData.data,
          };
        } else if (lowerMime.startsWith("image/")) {
          const imgObj: GeneratedImageOutput = {
            mimeType: part.inlineData.mimeType,
            dataBase64: part.inlineData.data,
          };
          if (!out.image) {
            out.image = imgObj;
          } else {
            out.extraImages = [...(out.extraImages ?? []), imgObj];
          }
        } else {
          const nextFileIdx = (out.files?.length ?? 0) + 1;
          out.files = [
            ...(out.files ?? []),
            buildInlineGeneratedFile(part.inlineData.mimeType, part.inlineData.data, nextFileIdx),
          ];
        }
      } else if (typeof part.text === "string" && part.text.length > 0) {
        if (part.thought) {
          out.reasoningDelta = (out.reasoningDelta ?? "") + part.text;
        } else {
          out.textDelta = (out.textDelta ?? "") + part.text;
        }
      }
    }

    const grounding = firstCandidate?.groundingMetadata;
    if (grounding) {
      const queries = Array.isArray(grounding.webSearchQueries)
        ? grounding.webSearchQueries.filter((q): q is string => typeof q === "string" && q.trim().length > 0)
        : [];
      const chunks = Array.isArray(grounding.groundingChunks) ? grounding.groundingChunks : [];
      const citedChunkIndices = new Set<number>();
      if (Array.isArray(grounding.groundingSupports)) {
        for (const support of grounding.groundingSupports) {
          if (Array.isArray(support?.groundingChunkIndices)) {
            for (const idx of support.groundingChunkIndices) {
              if (typeof idx === "number") citedChunkIndices.add(idx);
            }
          }
        }
      }
      const normalizedByChunkIdx = new Map<number, ProviderWebSource>();
      for (let i = 0; i < chunks.length; i += 1) {
        const gc = chunks[i];
        const src = normalizeWebSource(
          gc?.web?.uri,
          gc?.web?.title,
          citedChunkIndices.has(i) ? true : undefined,
        );
        if (src) {
          webSources.push(src);
          normalizedByChunkIdx.set(i, src);
        }
      }
      if (Array.isArray(grounding.groundingSupports)) {
        for (const support of grounding.groundingSupports) {
          const segText =
            typeof support?.segment?.text === "string" ? support.segment.text.trim() : "";
          const segEnd =
            typeof support?.segment?.endIndex === "number" && Number.isFinite(support.segment.endIndex)
              ? support.segment.endIndex
              : undefined;
          const indices = Array.isArray(support?.groundingChunkIndices)
            ? support.groundingChunkIndices
            : [];
          const spanSources: ProviderWebSource[] = [];
          for (const idx of indices) {
            if (typeof idx !== "number") continue;
            const s = normalizedByChunkIdx.get(idx);
            if (s && !spanSources.some((existing) => existing.url === s.url)) {
              spanSources.push({ ...s, cited: true });
            }
          }
          if (spanSources.length > 0 && (segText.length >= 6 || segEnd !== undefined)) {
            webGroundingSpans.push({
              ...(segText.length >= 6 ? { segmentText: segText } : {}),
              ...(segEnd !== undefined ? { endIndex: segEnd } : {}),
              sources: spanSources,
            });
          }
        }
      }
      if (queries.length > 0 || webSources.length > 0) {
        serverToolActivities.push({
          id: "gemini-google-search",
          name: "Google Search",
          status: "done",
          ...(queries.length > 0 ? { summary: queries.slice(0, 3).join("; ").slice(0, 140) } : {}),
        });
      }
    }

    const urlCtx = firstCandidate?.urlContextMetadata;
    if (urlCtx && Array.isArray(urlCtx.urlMetadata) && urlCtx.urlMetadata.length > 0) {
      const retrievedUrls: string[] = [];
      for (const entry of urlCtx.urlMetadata) {
        const src = normalizeWebSource(entry.retrievedUrl);
        if (src) {
          webSources.push(src);
          retrievedUrls.push(src.title);
        }
      }
      if (retrievedUrls.length > 0) {
        serverToolActivities.push({
          id: "gemini-url-context",
          name: "URL Context",
          status: "done",
          summary: retrievedUrls.slice(0, 3).join(", ").slice(0, 140),
        });
      }
    }

    if (geminiRawParts.length > 0) {
      out.geminiRawParts = geminiRawParts;
    }
    if (serverToolActivities.length > 0) {
      out.serverToolActivities = serverToolActivities;
    }
    if (webSources.length > 0) {
      out.webSources = webSources;
    }
    if (webGroundingSpans.length > 0) {
      out.webGroundingSpans = webGroundingSpans;
    }

    const usageMeta = parsed.usageMetadata as
      | {
          promptTokenCount?: number;
          candidatesTokenCount?: number;
          thoughtsTokenCount?: number;
          cachedContentTokenCount?: number;
        }
      | undefined;
    if (usageMeta) {
      out.usage = {
        inputTokens: usageMeta.promptTokenCount ?? 0,
        outputTokens: usageMeta.candidatesTokenCount ?? 0,
        reasoningTokens: usageMeta.thoughtsTokenCount,
        ...(typeof usageMeta.cachedContentTokenCount === "number" &&
        usageMeta.cachedContentTokenCount > 0
          ? { cacheReadTokens: usageMeta.cachedContentTokenCount }
          : {}),
      };
    }

    return out.textDelta ||
      out.reasoningDelta ||
      out.geminiRawParts ||
      out.image ||
      out.extraImages ||
      out.audio ||
      out.files ||
      out.completedToolCalls ||
      out.serverToolActivities ||
      out.webSources ||
      out.webGroundingSpans ||
      out.stopReason ||
      out.usage
      ? out
      : null;
  }

  // OpenAI Responses API SSE events (`POST /v1/responses`)
  const responseEventType = typeof parsed.type === "string" ? parsed.type : evt.event;
  if (responseEventType === "error" || responseEventType === "response.failed") {
    const errObj =
      (parsed.error as { message?: string } | undefined) ??
      ((parsed.response as { error?: { message?: string } } | undefined)?.error);
    return {
      streamError: errObj?.message || "OpenAI response stream failed.",
    };
  }
  if (responseEventType.startsWith("response.")) {
    if (responseEventType === "response.audio.delta" && typeof parsed.delta === "string" && parsed.delta) {
      return {
        audio: {
          mimeType: "audio/wav",
          dataBase64: parsed.delta,
        },
      };
    }
    if (responseEventType === "response.output_text.delta" && typeof parsed.delta === "string") {
      return parsed.delta.length > 0 ? { textDelta: parsed.delta } : null;
    }
    if (responseEventType === "response.output_text.annotation.added") {
      const ann = parsed.annotation as
        | {
            type?: string;
            url?: string;
            title?: string;
            start_index?: number;
            end_index?: number;
            container_id?: string;
            file_id?: string;
            filename?: string;
          }
        | undefined;
      if (ann?.type === "url_citation") {
        const src = normalizeWebSource(ann.url, ann.title, true);
        if (!src) return null;
        const endIndex =
          typeof ann.end_index === "number" && Number.isFinite(ann.end_index) && ann.end_index > 0
            ? ann.end_index
            : undefined;
        return {
          webSources: [src],
          ...(endIndex !== undefined
            ? { webGroundingSpans: [{ endIndex, sources: [src] }] }
            : {}),
        };
      }
      if (
        ann?.type === "container_file_citation" &&
        typeof ann.container_id === "string" &&
        ann.container_id.trim() &&
        typeof ann.file_id === "string" &&
        ann.file_id.trim()
      ) {
        const fname = typeof ann.filename === "string" ? ann.filename.trim() : "";
        return {
          generatedFiles: [
            {
              provider: "openai",
              containerId: ann.container_id.trim(),
              fileId: ann.file_id.trim(),
              ...(fname ? { filename: fname } : {}),
            },
          ],
        };
      }
      return null;
    }
    if (
      (responseEventType === "response.reasoning_summary_text.delta" ||
        responseEventType === "response.reasoning_text.delta") &&
      typeof parsed.delta === "string"
    ) {
      return parsed.delta.length > 0 ? { reasoningDelta: parsed.delta } : null;
    }
    if (responseEventType === "response.reasoning_summary_part.added") {
      const summaryIdx = typeof parsed.summary_index === "number" ? parsed.summary_index : 0;
      return summaryIdx > 0
        ? { reasoningStarted: true, reasoningDelta: "\n\n" }
        : { reasoningStarted: true };
    }
    if (responseEventType === "response.output_item.added") {
      const idx = typeof parsed.output_index === "number" ? parsed.output_index : 0;
      const item = parsed.item as
        | { type?: string; id?: string; call_id?: string; name?: string }
        | undefined;
      if (item?.type === "reasoning") {
        return { reasoningStarted: true };
      }
      if (item?.type === "function_call" && item.name) {
        return {
          toolCallDeltas: [
            {
              index: idx,
              id: item.call_id || item.id || `oai-call-${idx}`,
              name: item.name,
            },
          ],
        };
      }
      if (item?.type === "web_search_call") {
        return {
          serverToolActivities: [
            {
              id: item.id || `oai-ws-${idx}`,
              name: "Web Search",
              status: "running",
            },
          ],
        };
      }
      if (item?.type === "code_interpreter_call") {
        return {
          serverToolActivities: [
            {
              id: item.id || `oai-ci-${idx}`,
              name: "Code Interpreter",
              status: "running",
            },
          ],
        };
      }
      if (item?.type === "image_generation_call") {
        return {
          serverToolActivities: [
            {
              id: item.id || `oai-ig-${idx}`,
              name: "Image Generation",
              status: "running",
            },
          ],
        };
      }
      return null;
    }
    if (responseEventType === "response.output_item.done") {
      const idx = typeof parsed.output_index === "number" ? parsed.output_index : 0;
      const rawItem = parsed.item as Record<string, unknown> | undefined;
      const openAiOutputItem =
        rawItem && typeof rawItem === "object" ? { index: idx, item: { ...rawItem } } : undefined;
      const item = rawItem as
        | {
            type?: string;
            id?: string;
            call_id?: string;
            name?: string;
            arguments?: string;
            status?: string;
            result?: string;
            output_format?: string;
            revised_prompt?: string;
            action?: {
              query?: string;
              url?: string;
              sources?: Array<{ url?: string; title?: string }>;
            };
            outputs?: Array<{ type?: string; logs?: string; url?: string }>;
          }
        | undefined;
      if (item?.type === "reasoning") {
        return { reasoningEnded: true, openAiOutputItem };
      }
      if (item?.type === "function_call") {
        const callId =
          (typeof item.call_id === "string" && item.call_id) ||
          (typeof item.id === "string" && item.id) ||
          `oai-call-${idx}`;
        const hasToolMeta = Boolean(item.name || typeof item.arguments === "string" || item.call_id);
        return {
          ...(hasToolMeta
            ? {
                toolCallDeltas: [
                  {
                    index: idx,
                    id: callId,
                    ...(typeof item.name === "string" && item.name ? { name: item.name } : {}),
                    ...(typeof item.arguments === "string"
                      ? { argumentsFull: item.arguments }
                      : {}),
                  },
                ],
              }
            : {}),
          openAiOutputItem,
        };
      }
      if (item?.type === "web_search_call") {
        const webSources: ProviderWebSource[] = [];
        if (Array.isArray(item.action?.sources)) {
          for (const s of item.action.sources) {
            const src = normalizeWebSource(s.url, s.title);
            if (src) webSources.push(src);
          }
        }
        const singleUrl = normalizeWebSource(item.action?.url);
        if (singleUrl) webSources.push(singleUrl);
        const summary =
          typeof item.action?.query === "string" && item.action.query.trim()
            ? item.action.query.trim().slice(0, 140)
            : webSources.length > 0
              ? `${webSources.length} source${webSources.length === 1 ? "" : "s"}`
              : undefined;
        return {
          serverToolActivities: [
            {
              id: item.id || `oai-ws-${idx}`,
              name: "Web Search",
              status: item.status === "failed" ? "error" : "done",
              ...(summary ? { summary } : {}),
            },
          ],
          ...(webSources.length > 0 ? { webSources } : {}),
          openAiOutputItem,
        };
      }
      if (item?.type === "code_interpreter_call") {
        const parsedImages: GeneratedImageOutput[] = [];
        const logChunks: string[] = [];
        let summary: string | undefined;
        const containerId =
          typeof (rawItem as { container_id?: unknown } | undefined)?.container_id === "string"
            ? String((rawItem as { container_id?: string }).container_id).trim()
            : "";
        const rawCode =
          typeof (rawItem as { code?: unknown } | undefined)?.code === "string"
            ? String((rawItem as { code?: string }).code)
            : "";
        const extracted = rawItem ? extractOpenAiContainerFiles([rawItem]) : { files: [], containerIds: [] };
        if (Array.isArray(item.outputs)) {
          for (const output of item.outputs) {
            if (output.type === "image" && output.url) {
              const parsedImg = parseDataImageUri(output.url);
              if (parsedImg) parsedImages.push(parsedImg);
            } else if (output.type === "logs" && typeof output.logs === "string" && output.logs.trim()) {
              logChunks.push(output.logs);
              if (!summary) {
                summary = output.logs.trim().slice(0, 120);
              }
            }
          }
        }
        const joinedLogs = logChunks.join("\n").trim();
        const codeExecution: CodeExecutionDetail | undefined =
          rawCode.trim() || joinedLogs || item.status
            ? {
                language: "python",
                ...(rawCode.trim() ? { code: rawCode.slice(0, 24_000) } : {}),
                ...(joinedLogs
                  ? item.status === "failed"
                    ? { stderr: joinedLogs.slice(0, 12_000) }
                    : { stdout: joinedLogs.slice(0, 24_000) }
                  : {}),
                ...(item.status ? { outcome: item.status } : {}),
              }
            : undefined;
        return {
          serverToolActivities: [
            {
              id: item.id || `oai-ci-${idx}`,
              name: "Code Interpreter",
              status: item.status === "failed" ? "error" : "done",
              ...(summary ? { summary } : {}),
              ...(codeExecution ? { codeExecution } : {}),
            },
          ],
          ...(parsedImages.length > 0 ? { image: parsedImages[0] } : {}),
          ...(parsedImages.length > 1 ? { extraImages: parsedImages.slice(1) } : {}),
          ...(extracted.files.length > 0 ? { generatedFiles: extracted.files } : {}),
          ...(containerId ? { openAiCodeInterpreterContainerId: containerId } : {}),
          openAiOutputItem,
        };
      }
      if (item?.type === "message" && rawItem) {
        const extracted = extractOpenAiContainerFiles([rawItem]);
        if (extracted.files.length > 0) {
          return {
            generatedFiles: extracted.files,
            openAiOutputItem,
          };
        }
      }
      if (item?.type === "image_generation_call") {
        const rawFmt = (item.output_format || "png").toLowerCase();
        const mimeType = rawFmt === "jpg" || rawFmt === "jpeg"
          ? "image/jpeg"
          : rawFmt === "webp"
            ? "image/webp"
            : "image/png";
        const generatedImg: GeneratedImageOutput | undefined =
          typeof item.result === "string" && item.result.trim().length > 0
            ? { mimeType, dataBase64: item.result.trim() }
            : undefined;
        return {
          serverToolActivities: [
            {
              id: item.id || `oai-ig-${idx}`,
              name: "Image Generation",
              status: item.status === "failed" ? "error" : "done",
              ...(item.revised_prompt ? { summary: item.revised_prompt.slice(0, 140) } : {}),
            },
          ],
          ...(generatedImg ? { image: generatedImg } : {}),
          openAiOutputItem,
        };
      }
      return openAiOutputItem ? { openAiOutputItem } : null;
    }
    if (
      responseEventType === "response.function_call_arguments.delta" &&
      typeof parsed.delta === "string"
    ) {
      const idx = typeof parsed.output_index === "number" ? parsed.output_index : 0;
      return {
        toolCallDeltas: [{ index: idx, argumentsDelta: parsed.delta }],
      };
    }
    if (
      responseEventType === "response.function_call_arguments.done" &&
      typeof parsed.arguments === "string"
    ) {
      const idx = typeof parsed.output_index === "number" ? parsed.output_index : 0;
      return {
        toolCallDeltas: [{ index: idx, argumentsFull: parsed.arguments }],
      };
    }
    if (responseEventType === "response.completed") {
      const responseObj = parsed.response as
        | {
            output?: unknown[];
            usage?: {
              input_tokens?: number;
              output_tokens?: number;
              input_tokens_details?: { cached_tokens?: number };
              output_tokens_details?: { reasoning_tokens?: number };
            };
          }
        | undefined;
      const usage = responseObj?.usage;
      const completedOutput = Array.isArray(responseObj?.output)
        ? responseObj.output.filter(
            (entry): entry is Record<string, unknown> => Boolean(entry && typeof entry === "object"),
          )
        : undefined;
      const cachedTokens = usage?.input_tokens_details?.cached_tokens;
      return {
        done: true,
        ...(completedOutput && completedOutput.length > 0
          ? { openAiCompletedOutput: completedOutput.map((entry) => ({ ...entry })) }
          : {}),
        ...(usage
          ? {
              usage: {
                inputTokens: usage.input_tokens ?? 0,
                outputTokens: usage.output_tokens ?? 0,
                reasoningTokens: usage.output_tokens_details?.reasoning_tokens,
                ...(typeof cachedTokens === "number" && cachedTokens > 0
                  ? { cacheReadTokens: cachedTokens }
                  : {}),
              },
            }
          : {}),
      };
    }
    return null;
  }

  // OpenAI-compatible Chat Completions SSE chunks (`POST /v1/chat/completions`)
  const out: ParsedStreamChunk = {};
  const choices = parsed.choices as
    | Array<{
        delta?: {
          content?: string | null;
          reasoning_content?: string | null;
          reasoning?: string | null;
          reasoning_details?: unknown[];
          audio?: { data?: string; transcript?: string; format?: string };
          tool_calls?: Array<{
            index?: number;
            id?: string;
            function?: { name?: string; arguments?: string };
          }>;
        };
        finish_reason?: string | null;
      }>
    | undefined;

  const delta = choices?.[0]?.delta;
  const finishReason = choices?.[0]?.finish_reason;
  if (typeof finishReason === "string" && finishReason.trim().length > 0) {
    out.stopReason = finishReason.trim();
  }
  if (typeof delta?.reasoning_content === "string" && delta.reasoning_content.length > 0) {
    out.reasoningDelta = delta.reasoning_content;
    out.openAiReasoningField = "reasoning_content";
  } else if (typeof delta?.reasoning === "string" && delta.reasoning.length > 0) {
    out.reasoningDelta = delta.reasoning;
    out.openAiReasoningField = "reasoning";
  }
  if (Array.isArray(delta?.reasoning_details) && delta.reasoning_details.length > 0) {
    const validDetails = delta.reasoning_details.filter(
      (entry): entry is Record<string, unknown> => Boolean(entry && typeof entry === "object"),
    );
    if (validDetails.length > 0) {
      out.openAiReasoningDetailsDelta = validDetails.map((entry) => ({ ...entry }));
    }
  }
  if (typeof delta?.content === "string" && delta.content.length > 0) {
    out.textDelta = delta.content;
  }
  if (delta?.audio?.data) {
    const fmt = (delta.audio.format || "wav").toLowerCase();
    out.audio = {
      mimeType: fmt === "mp3" ? "audio/mpeg" : fmt === "opus" ? "audio/ogg" : `audio/${fmt}`,
      dataBase64: delta.audio.data,
      transcript: delta.audio.transcript,
    };
  }
  if (Array.isArray(delta?.tool_calls) && delta.tool_calls.length > 0) {
    out.toolCallDeltas = delta.tool_calls.map((tc, i) => ({
      index: typeof tc.index === "number" ? tc.index : i,
      id: tc.id,
      name: tc.function?.name,
      argumentsDelta: tc.function?.arguments,
    }));
  }

  const usage = parsed.usage as
    | {
        prompt_tokens?: number;
        completion_tokens?: number;
        prompt_cache_hit_tokens?: number;
        prompt_tokens_details?: { cached_tokens?: number };
        completion_tokens_details?: { reasoning_tokens?: number };
      }
    | undefined;
  if (usage) {
    const cachedTokens =
      usage.prompt_tokens_details?.cached_tokens ?? usage.prompt_cache_hit_tokens;
    out.usage = {
      inputTokens: usage.prompt_tokens ?? 0,
      outputTokens: usage.completion_tokens ?? 0,
      reasoningTokens: usage.completion_tokens_details?.reasoning_tokens,
      ...(typeof cachedTokens === "number" && cachedTokens > 0
        ? { cacheReadTokens: cachedTokens }
        : {}),
    };
  }

  return out.textDelta ||
    out.reasoningDelta ||
    out.openAiReasoningDetailsDelta ||
    out.audio ||
    out.toolCallDeltas ||
    out.stopReason ||
    out.usage
    ? out
    : null;
}

/**
 * Builds an embedding request for BYOK OpenAI-compatible endpoints (OpenAI, Ollama, LM Studio,
 * OpenRouter) or Google Gemini Embedding API (FR-1.3).
 */
export function buildEmbeddingRequest(options: {
  profile: ProviderProfile;
  apiKey: string;
  inputs: string[];
}): BuiltProviderRequest {
  const { profile, apiKey, inputs } = options;
  const apiStyle = resolveApiStyle(profile.category, profile.apiStyle);
  const baseUrl = normalizeBaseUrl(profile.baseUrl, profile.category);

  if (apiStyle === "claude") {
    throw new Error(
      "Anthropic Claude API does not expose an embeddings endpoint. Configure an OpenAI, Google, or local Ollama profile for the Embedding role.",
    );
  }

  if (apiStyle === "google") {
    const cleanModel = profile.model.trim().replace(/^models\//i, "");
    const encodedModel = encodeURIComponent(cleanModel);
    const headers = mergeCustomHeaders(
      {
        "Content-Type": "application/json",
        "x-goog-api-key": apiKey.trim(),
      },
      profile.customHeaders,
    );

    if (inputs.length <= 1) {
      return {
        url: `${baseUrl}/models/${encodedModel}:embedContent`,
        headers,
        body: {
          content: { parts: [{ text: inputs[0] ?? "" }] },
        },
      };
    }

    return {
      url: `${baseUrl}/models/${encodedModel}:batchEmbedContents`,
      headers,
      body: {
        requests: inputs.map((text) => ({
          model: `models/${cleanModel}`,
          content: { parts: [{ text }] },
        })),
      },
    };
  }

  // Native Ollama `/api/embed` when user configures bare Ollama host (e.g. `http://localhost:11434` without `/v1`)
  const isNativeOllama =
    profile.category === "other" &&
    /:11434(?:\/api)?$/i.test(baseUrl) &&
    !/\/v1$/i.test(baseUrl);
  const baseHeaders: Record<string, string> = {
    "Content-Type": "application/json",
  };
  if (apiKey.trim()) {
    baseHeaders.Authorization = `Bearer ${apiKey.trim()}`;
  }

  if (isNativeOllama) {
    const root = baseUrl.replace(/\/api$/i, "");
    return {
      url: `${root}/api/embed`,
      headers: mergeCustomHeaders(baseHeaders, profile.customHeaders),
      body: {
        model: profile.model,
        input: inputs.length === 1 ? inputs[0] : inputs,
      },
    };
  }

  // OpenAI-style /embeddings (OpenAI, Ollama `/v1`, LM Studio, OpenRouter, custom)
  return {
    url: `${baseUrl}/embeddings`,
    headers: mergeCustomHeaders(baseHeaders, profile.customHeaders),
    body: {
      model: profile.model,
      input: inputs.length === 1 ? inputs[0] : inputs,
    },
  };
}

export function parseEmbeddingResponse(
  apiStyle: ApiWireStyle,
  model: string,
  rawJson: unknown,
): EmbeddingResult {
  const obj = (rawJson ?? {}) as Record<string, unknown>;

  if (apiStyle === "google") {
    const vectors: number[][] = [];
    const single = obj.embedding as { values?: number[] } | undefined;
    if (Array.isArray(single?.values)) {
      vectors.push(single.values);
    }
    const batch = obj.embeddings as Array<{ values?: number[] }> | undefined;
    if (Array.isArray(batch)) {
      for (const item of batch) {
        if (Array.isArray(item?.values)) {
          vectors.push(item.values);
        }
      }
    }
    return {
      vectors,
      model,
      dimensions: vectors[0]?.length ?? 0,
    };
  }

  const data = obj.data as Array<{ index?: number; embedding?: number[] }> | undefined;
  let vectors: number[][] = [];
  if (Array.isArray(data)) {
    const sorted = [...data].sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
    vectors = sorted
      .map((entry) => entry.embedding)
      .filter((vec): vec is number[] => Array.isArray(vec));
  } else if (Array.isArray(obj.embeddings)) {
    // Ollama native `/api/embed` returns `{ embeddings: number[][] }`
    vectors = (obj.embeddings as unknown[]).filter(
      (vec): vec is number[] => Array.isArray(vec) && (vec.length === 0 || typeof vec[0] === "number"),
    );
  } else if (Array.isArray(obj.embedding)) {
    // Legacy Ollama `/api/embeddings` returns `{ embedding: number[] }`
    vectors = [obj.embedding as number[]];
  }
  const usage = obj.usage as { prompt_tokens?: number; total_tokens?: number } | undefined;

  return {
    vectors,
    model: typeof obj.model === "string" ? obj.model : model,
    dimensions: vectors[0]?.length ?? 0,
    inputTokens: usage?.prompt_tokens ?? usage?.total_tokens,
  };
}

/**
 * Builds a live `GET /models` discovery request for OpenAI-style, Claude-style, or Google Gemini.
 */
export function buildListModelsRequest(options: {
  profile: ProviderProfile;
  apiKey: string;
}): { url: string; headers: Record<string, string> } {
  const { profile, apiKey } = options;
  const apiStyle = resolveApiStyle(profile.category, profile.apiStyle);
  const baseUrl = normalizeBaseUrl(profile.baseUrl, profile.category);

  if (apiStyle === "claude") {
    const headers: Record<string, string> = {
      "anthropic-version": "2023-06-01",
    };
    if (apiKey.trim()) {
      headers["x-api-key"] = apiKey.trim();
    }
    return {
      url: `${baseUrl}/models?limit=100`,
      headers: mergeCustomHeaders(headers, profile.customHeaders),
    };
  }

  if (apiStyle === "google") {
    const headers: Record<string, string> = {};
    if (apiKey.trim()) {
      headers["x-goog-api-key"] = apiKey.trim();
    }
    return {
      url: `${baseUrl}/models?pageSize=100`,
      headers: mergeCustomHeaders(headers, profile.customHeaders),
    };
  }

  const headers: Record<string, string> = {};
  if (apiKey.trim()) {
    headers.Authorization = `Bearer ${apiKey.trim()}`;
  }
  return {
    url: `${baseUrl}/models`,
    headers: mergeCustomHeaders(headers, profile.customHeaders),
  };
}

export function extractModelContextWindowFromApiEntry(
  rawObj: Record<string, unknown> | undefined,
): number | undefined {
  if (!rawObj || typeof rawObj !== "object") return undefined;
  const topProvider =
    rawObj.top_provider && typeof rawObj.top_provider === "object"
      ? (rawObj.top_provider as Record<string, unknown>)
      : undefined;
  const architecture =
    rawObj.architecture && typeof rawObj.architecture === "object"
      ? (rawObj.architecture as Record<string, unknown>)
      : undefined;
  const limits =
    rawObj.limits && typeof rawObj.limits === "object"
      ? (rawObj.limits as Record<string, unknown>)
      : undefined;
  const metadata =
    rawObj.metadata && typeof rawObj.metadata === "object"
      ? (rawObj.metadata as Record<string, unknown>)
      : undefined;

  const candidates: unknown[] = [
    rawObj.inputTokenLimit,
    rawObj.input_token_limit,
    rawObj.max_input_tokens,
    rawObj.context_length,
    rawObj.context_window,
    rawObj.contextWindow,
    rawObj.max_context_length,
    rawObj.max_context_tokens,
    rawObj.max_model_len,
    rawObj.loaded_context_length,
    rawObj.n_ctx,
    topProvider?.context_length,
    architecture?.context_length,
    limits?.context,
    limits?.context_length,
    limits?.max_input_tokens,
    limits?.input,
    metadata?.context_length,
    metadata?.context_window,
  ];
  for (const val of candidates) {
    const clean = sanitizeContextWindowValue(val);
    if (clean !== undefined) return clean;
  }
  return undefined;
}

export interface ParsedListModelsResult {
  models: string[];
  modelContextWindows: Record<string, number>;
}

export function parseListModelsResponseWithMetadata(
  apiStyle: ApiWireStyle,
  rawJson: unknown,
  category?: ProviderProfile["category"],
): ParsedListModelsResult {
  const obj = (rawJson ?? {}) as Record<string, unknown>;
  const seen = new Set<string>();
  const entries: FetchedModelEntry[] = [];
  const modelContextWindows: Record<string, number> = {};

  const push = (id: unknown, rawObj?: Record<string, unknown>) => {
    if (typeof id !== "string") return;
    const cleaned = id.trim().replace(/^models\//, "");
    if (!cleaned || seen.has(cleaned)) return;
    seen.add(cleaned);
    const createdAtMs = rawObj
      ? (parseModelReleaseTimestampMs(rawObj.created_at) ??
        parseModelReleaseTimestampMs(rawObj.created) ??
        parseModelReleaseTimestampMs(rawObj.createTime) ??
        parseModelReleaseTimestampMs(rawObj.create_time) ??
        parseModelReleaseTimestampMs(rawObj.release_date) ??
        parseModelReleaseTimestampMs(rawObj.modified_at))
      : undefined;
    const apiContextWindow = extractModelContextWindowFromApiEntry(rawObj);
    if (apiContextWindow !== undefined) {
      modelContextWindows[cleaned] = apiContextWindow;
    }
    entries.push({ id: cleaned, createdAtMs });
  };

  if (apiStyle === "google") {
    const models = obj.models as
      | Array<Record<string, unknown> & { name?: string; supportedGenerationMethods?: string[] }>
      | undefined;
    if (Array.isArray(models)) {
      for (const m of models) {
        if (
          Array.isArray(m?.supportedGenerationMethods) &&
          m.supportedGenerationMethods.length > 0 &&
          !m.supportedGenerationMethods.some((g) => /generateContent|embedContent|predict/i.test(g))
        ) {
          continue;
        }
        push(m?.name, m);
      }
    }
    return {
      models: sortModelsByReleaseRecency(entries, category ?? "google"),
      modelContextWindows,
    };
  }

  const data = obj.data as Array<Record<string, unknown> & { id?: string }> | undefined;
  if (Array.isArray(data)) {
    for (const m of data) {
      const id = typeof m?.id === "string" ? m.id.trim() : "";
      // Exclude legacy non-chat audio/moderation/completion/fine-tune/dall-e endpoints from OpenAI
      // model lists while preserving modern image generation (`gpt-image-*`) and embedding models.
      if (
        category === "openai" &&
        (/(?:^|[-/])(?:whisper|tts|dall-e|moderation|omni-moderation|babbage|davinci|ada-002|realtime|transcribe|audio-preview|sora)/i.test(
          id,
        ) ||
          /^ft:/i.test(id))
      ) {
        continue;
      }
      push(id, m);
    }
  }
  return {
    models: sortModelsByReleaseRecency(entries, category),
    modelContextWindows,
  };
}

export function parseListModelsResponse(
  apiStyle: ApiWireStyle,
  rawJson: unknown,
  category?: ProviderProfile["category"],
): string[] {
  return parseListModelsResponseWithMetadata(apiStyle, rawJson, category).models;
}

/**
 * Builds an OpenAI native `/responses/compact` compaction request (prioritized before custom prompts).
 */
export function buildOpenAiNativeCompactRequest(options: {
  profile: ProviderProfile;
  apiKey: string;
  messages: LlmChatMessage[];
  instructions?: string;
}): BuiltProviderRequest {
  const { profile, apiKey, messages, instructions: customInstructions } = options;
  const baseUrl = normalizeBaseUrl(profile.baseUrl, profile.category);
  const { instructions: extractedInstructions, input } = buildOpenAiResponsesInput(messages);
  const instructions = extractedInstructions || customInstructions?.trim() || undefined;

  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };
  if (apiKey.trim()) {
    headers.Authorization = `Bearer ${apiKey.trim()}`;
  }

  return {
    url: `${baseUrl}/responses/compact`,
    headers: mergeCustomHeaders(headers, profile.customHeaders),
    body: {
      model: profile.model,
      ...(instructions ? { instructions } : {}),
      input,
    },
  };
}

/**
 * Extracts either a human-readable summary or OpenAI's opaque `encrypted_content` compaction item
 * (plus any provider-reported compacted output token count) from `POST /v1/responses/compact`.
 */
export function parseOpenAiNativeCompactPayload(rawJson: unknown): {
  summary: string;
  encryptedContent?: string;
  reportedOutputTokens?: number;
} | null {
  if (!rawJson || typeof rawJson !== "object") return null;
  const obj = rawJson as Record<string, unknown>;
  const outputs = Array.isArray(obj.output) ? (obj.output as Array<Record<string, unknown>>) : [];
  const usageObj =
    obj.usage && typeof obj.usage === "object"
      ? (obj.usage as { output_tokens?: number; total_tokens?: number })
      : undefined;
  const reportedOutputTokens =
    typeof usageObj?.output_tokens === "number" && usageObj.output_tokens > 0
      ? Math.round(usageObj.output_tokens)
      : undefined;
  const textSnippets: string[] = [];
  let encryptedContent: string | undefined;

  for (const item of outputs) {
    if (
      item.type === "compaction" &&
      typeof item.encrypted_content === "string" &&
      item.encrypted_content.trim()
    ) {
      encryptedContent = item.encrypted_content.trim();
    }
    if (typeof item.summary === "string" && item.summary.trim()) {
      textSnippets.push(item.summary.trim());
    }
    if (Array.isArray(item.summary)) {
      for (const s of item.summary as Array<{ text?: string }>) {
        if (typeof s?.text === "string" && s.text.trim()) {
          textSnippets.push(s.text.trim());
        }
      }
    }
    if (Array.isArray(item.content)) {
      for (const c of item.content as Array<{ text?: string; type?: string }>) {
        if (typeof c?.text === "string" && c.text.trim()) {
          textSnippets.push(c.text.trim());
        }
      }
    }
    if (typeof item.text === "string" && item.text.trim()) {
      textSnippets.push(item.text.trim());
    }
  }

  if (textSnippets.length > 0) {
    return {
      summary: textSnippets.join("\n\n").trim(),
      encryptedContent,
      reportedOutputTokens,
    };
  }
  if (typeof obj.output_text === "string" && obj.output_text.trim()) {
    return { summary: obj.output_text.trim(), encryptedContent, reportedOutputTokens };
  }
  if (encryptedContent) {
    return {
      summary:
        "Conversation context compacted natively via OpenAI `/v1/responses/compact` (encrypted server-side context state preserved for continuation).",
      encryptedContent,
      reportedOutputTokens,
    };
  }
  return null;
}

/**
 * Extracts a human-readable & continuation-ready compaction summary from OpenAI's `/responses/compact` response.
 */
export function parseOpenAiNativeCompactResponse(rawJson: unknown): string | null {
  return parseOpenAiNativeCompactPayload(rawJson)?.summary ?? null;
}

/**
 * Builds an Anthropic Messages API native Context Compaction request (`compact-2026-01-12` beta).
 * Respects Anthropic's 50,000-token minimum `trigger.value` requirement and passes custom
 * academic compaction `instructions` so server-side compaction stays dense and high-signal.
 */
export function buildClaudeNativeCompactRequest(options: {
  profile: ProviderProfile;
  apiKey: string;
  messages: LlmChatMessage[];
  instructions?: string;
  maxOutputTokens?: number;
}): BuiltProviderRequest {
  const {
    profile,
    apiKey,
    messages,
    instructions,
    maxOutputTokens = 1024,
  } = options;
  const baseUrl = normalizeBaseUrl(profile.baseUrl, profile.category);
  const { systemBlocks, messages: anthropicMessages } = buildAnthropicMessages(messages);
  const system = systemBlocks.map((b) => b.text).join("\n\n");

  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "anthropic-version": "2023-06-01",
    "anthropic-beta": "compact-2026-01-12",
  };
  if (apiKey.trim()) {
    headers["x-api-key"] = apiKey.trim();
  }

  return {
    url: `${baseUrl}/messages`,
    headers: mergeCustomHeaders(headers, profile.customHeaders),
    body: {
      model: profile.model,
      max_tokens: Math.max(512, Math.round(maxOutputTokens)),
      stream: false,
      ...(system ? { system } : {}),
      messages: [
        ...anthropicMessages,
        {
          role: "user",
          content:
            "Confirm context compaction is complete and preserve all paper concepts, equations, page citations, and open questions.",
        },
      ],
      context_management: {
        edits: [
          {
            type: "compact_20260112",
            trigger: { type: "input_tokens", value: 50000 },
            pause_after_compaction: true,
            ...(instructions?.trim() ? { instructions: instructions.trim() } : {}),
          },
        ],
      },
    },
  };
}

/**
 * Extracts Anthropic's native `compaction` content block when returned by the API.
 */
export function parseClaudeNativeCompactResponse(rawJson: unknown): string | null {
  if (!rawJson || typeof rawJson !== "object") return null;
  const obj = rawJson as Record<string, unknown>;
  const content = Array.isArray(obj.content) ? (obj.content as Array<Record<string, unknown>>) : [];
  for (const block of content) {
    if (block.type === "compaction") {
      if (typeof block.content === "string" && block.content.trim()) {
        return block.content.trim();
      }
      if (typeof block.text === "string" && block.text.trim()) {
        return block.text.trim();
      }
    }
  }
  return null;
}

export type ImageGenerationProtocol =
  | "google-imagen"
  | "google-gemini-image"
  | "openai-responses-image"
  | "openrouter-chat-image"
  | "openai-images-api";

export interface BuiltImageGenerationRequest extends BuiltProviderRequest {
  protocol: ImageGenerationProtocol;
}

export interface ParsedImageGenerationPayload {
  images: Array<{ mimeType: string; dataBase64: string; caption?: string }>;
  imageUrls: string[];
  text?: string;
  revisedPrompt?: string;
}

function mapAspectRatioToOpenAiSize(aspectRatio: string | undefined, model: string): string {
  const ratio = (aspectRatio ?? "").trim();
  const isGptImage = /^gpt-image/i.test(model);
  if (ratio === "16:9" || ratio === "4:3" || ratio === "3:2") {
    return isGptImage ? "1536x1024" : "1792x1024";
  }
  if (ratio === "9:16" || ratio === "3:4" || ratio === "2:3") {
    return isGptImage ? "1024x1536" : "1024x1792";
  }
  return "1024x1024";
}

function resolveImageGenerationProtocol(profile: ProviderProfile): ImageGenerationProtocol {
  const apiStyle = resolveApiStyle(profile.category, profile.apiStyle);
  const model = profile.model.trim();
  const lowerModel = model.toLowerCase();
  const baseUrl = normalizeBaseUrl(profile.baseUrl, profile.category).toLowerCase();

  if (apiStyle === "google") {
    if (/(?:^|[-/])imagen(?:[-.]|$)/.test(lowerModel)) {
      return "google-imagen";
    }
    return "google-gemini-image";
  }
  if (profile.category === "openai" && !isDedicatedImageGenerationModel(model)) {
    return "openai-responses-image";
  }
  if (baseUrl.includes("openrouter")) {
    return "openrouter-chat-image";
  }
  return "openai-images-api";
}

/**
 * Builds a provider-appropriate image generation HTTP request across Google Imagen (`:predict`),
 * Google Gemini native image output (`:generateContent` with `responseModalities: ["TEXT", "IMAGE"]`),
 * OpenAI Responses API (`image_generation` tool), OpenRouter image-modalities chat, and
 * OpenAI / OpenAI-compatible `/images/generations`.
 */
export function buildImageGenerationRequest(options: {
  profile: ProviderProfile;
  apiKey: string;
  prompt: string;
  aspectRatio?: string;
}): BuiltImageGenerationRequest {
  const { profile, apiKey, prompt, aspectRatio } = options;
  const baseUrl = normalizeBaseUrl(profile.baseUrl, profile.category);
  const protocol = resolveImageGenerationProtocol(profile);
  const cleanPrompt = prompt.trim();
  const cleanRatio = aspectRatio?.trim() || undefined;

  if (protocol === "google-imagen") {
    const encodedModel = encodeURIComponent(profile.model.trim().replace(/^models\//i, ""));
    return {
      protocol,
      url: `${baseUrl}/models/${encodedModel}:predict`,
      headers: mergeCustomHeaders(
        {
          "Content-Type": "application/json",
          "x-goog-api-key": apiKey.trim(),
        },
        profile.customHeaders,
      ),
      body: {
        instances: [{ prompt: cleanPrompt }],
        parameters: {
          sampleCount: 1,
          ...(cleanRatio ? { aspectRatio: cleanRatio } : {}),
        },
      },
    };
  }

  if (protocol === "google-gemini-image") {
    const encodedModel = encodeURIComponent(profile.model.trim().replace(/^models\//i, ""));
    const generationConfig: Record<string, unknown> = {
      responseModalities: ["TEXT", "IMAGE"],
    };
    if (cleanRatio) {
      generationConfig.imageConfig = { aspectRatio: cleanRatio };
    }
    return {
      protocol,
      url: `${baseUrl}/models/${encodedModel}:generateContent`,
      headers: mergeCustomHeaders(
        {
          "Content-Type": "application/json",
          "x-goog-api-key": apiKey.trim(),
        },
        profile.customHeaders,
      ),
      body: {
        contents: [
          {
            role: "user",
            parts: [{ text: cleanPrompt }],
          },
        ],
        generationConfig,
      },
    };
  }

  if (protocol === "openai-responses-image") {
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
    };
    if (apiKey.trim()) {
      headers.Authorization = `Bearer ${apiKey.trim()}`;
    }
    return {
      protocol,
      url: `${baseUrl}/responses`,
      headers: mergeCustomHeaders(headers, profile.customHeaders),
      body: {
        model: profile.model,
        input: cleanPrompt,
        stream: false,
        store: false,
        tools: [{ type: "image_generation" }],
        tool_choice: { type: "image_generation" },
      },
    };
  }

  if (protocol === "openrouter-chat-image") {
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      "HTTP-Referer": "https://github.com/lemingshen/Prism",
      "X-Title": "Prism for Zotero",
    };
    if (apiKey.trim()) {
      headers.Authorization = `Bearer ${apiKey.trim()}`;
    }
    return {
      protocol,
      url: `${baseUrl}/chat/completions`,
      headers: mergeCustomHeaders(headers, profile.customHeaders),
      body: {
        model: profile.model,
        messages: [{ role: "user", content: cleanPrompt }],
        modalities: ["image", "text"],
        ...(cleanRatio ? { image_config: { aspect_ratio: cleanRatio } } : {}),
      },
    };
  }

  // OpenAI & OpenAI-compatible `/images/generations` (`gpt-image-*`, `dall-e-*`, `flux*`, `sdxl*`)
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };
  if (apiKey.trim()) {
    headers.Authorization = `Bearer ${apiKey.trim()}`;
  }
  const isGptImage = /^gpt-image/i.test(profile.model.trim());
  const body: Record<string, unknown> = {
    model: profile.model,
    prompt: cleanPrompt,
    n: 1,
    size: mapAspectRatioToOpenAiSize(cleanRatio, profile.model),
  };
  if (!isGptImage) {
    body.response_format = "b64_json";
  }

  return {
    protocol,
    url: `${baseUrl}/images/generations`,
    headers: mergeCustomHeaders(headers, profile.customHeaders),
    body,
  };
}

function parseDataUrlImage(
  rawUrl: string,
): { mimeType: string; dataBase64: string } | null {
  const match = rawUrl.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/s);
  if (!match?.[1] || !match[2]) return null;
  return { mimeType: match[1], dataBase64: match[2].trim() };
}

/**
 * Parses generated image payloads from any supported image generation protocol.
 */
export function parseImageGenerationResponse(
  protocol: ImageGenerationProtocol,
  rawJson: unknown,
): ParsedImageGenerationPayload {
  const images: ParsedImageGenerationPayload["images"] = [];
  const imageUrls: string[] = [];
  const texts: string[] = [];
  let revisedPrompt: string | undefined;

  if (!rawJson || typeof rawJson !== "object") {
    return { images, imageUrls };
  }
  const obj = rawJson as Record<string, unknown>;

  if (protocol === "google-imagen") {
    const preds = Array.isArray(obj.predictions)
      ? (obj.predictions as Array<Record<string, unknown>>)
      : [];
    for (const pred of preds) {
      const b64 = typeof pred.bytesBase64Encoded === "string" ? pred.bytesBase64Encoded.trim() : "";
      if (b64) {
        const mimeType =
          typeof pred.mimeType === "string" && pred.mimeType.trim()
            ? pred.mimeType.trim()
            : "image/png";
        images.push({ mimeType, dataBase64: b64 });
      }
    }
    return { images, imageUrls };
  }

  if (protocol === "google-gemini-image") {
    const candidates = Array.isArray(obj.candidates)
      ? (obj.candidates as Array<{
          content?: {
            parts?: Array<{
              text?: string;
              inlineData?: { mimeType?: string; mime_type?: string; data?: string };
              inline_data?: { mimeType?: string; mime_type?: string; data?: string };
            }>;
          };
        }>)
      : [];
    for (const cand of candidates) {
      for (const part of cand.content?.parts ?? []) {
        if (typeof part.text === "string" && part.text.trim()) {
          texts.push(part.text.trim());
        }
        const inline = part.inlineData ?? part.inline_data;
        const inlineMime = inline?.mimeType ?? inline?.mime_type;
        if (inline?.data && inlineMime?.toLowerCase().startsWith("image/")) {
          images.push({
            mimeType: inlineMime,
            dataBase64: inline.data.trim(),
          });
        }
      }
    }
    return {
      images,
      imageUrls,
      ...(texts.length > 0 ? { text: texts.join("\n\n") } : {}),
    };
  }

  if (protocol === "openai-responses-image") {
    const outputs = Array.isArray(obj.output)
      ? (obj.output as Array<Record<string, unknown>>)
      : [];
    for (const item of outputs) {
      if (item.type === "image_generation_call" && typeof item.result === "string" && item.result.trim()) {
        const caption =
          typeof item.revised_prompt === "string" && item.revised_prompt.trim()
            ? item.revised_prompt.trim()
            : undefined;
        if (caption && !revisedPrompt) revisedPrompt = caption;
        images.push({
          mimeType: "image/png",
          dataBase64: item.result.trim(),
          ...(caption ? { caption } : {}),
        });
      } else if (item.type === "message" && Array.isArray(item.content)) {
        for (const blk of item.content as Array<{ text?: string }>) {
          if (typeof blk?.text === "string" && blk.text.trim()) {
            texts.push(blk.text.trim());
          }
        }
      }
    }
    return {
      images,
      imageUrls,
      ...(texts.length > 0 ? { text: texts.join("\n\n") } : {}),
      ...(revisedPrompt ? { revisedPrompt } : {}),
    };
  }

  if (protocol === "openrouter-chat-image") {
    const choices = Array.isArray(obj.choices)
      ? (obj.choices as Array<{
          message?: {
            content?: string | Array<{ type?: string; text?: string; image_url?: { url?: string } }>;
            images?: Array<{ image_url?: { url?: string } }>;
          };
        }>)
      : [];
    const msg = choices[0]?.message;
    if (typeof msg?.content === "string" && msg.content.trim()) {
      texts.push(msg.content.trim());
    } else if (Array.isArray(msg?.content)) {
      for (const blk of msg.content) {
        if (typeof blk.text === "string" && blk.text.trim()) {
          texts.push(blk.text.trim());
        }
        const url = blk.image_url?.url?.trim();
        if (url) {
          const parsedData = parseDataUrlImage(url);
          if (parsedData) {
            images.push(parsedData);
          } else if (/^https?:\/\//i.test(url)) {
            imageUrls.push(url);
          }
        }
      }
    }
    for (const img of msg?.images ?? []) {
      const url = img.image_url?.url?.trim();
      if (!url) continue;
      const parsedData = parseDataUrlImage(url);
      if (parsedData) {
        images.push(parsedData);
      } else if (/^https?:\/\//i.test(url)) {
        imageUrls.push(url);
      }
    }
    return {
      images,
      imageUrls,
      ...(texts.length > 0 ? { text: texts.join("\n\n") } : {}),
    };
  }

  // `openai-images-api`
  const data = Array.isArray(obj.data) ? (obj.data as Array<Record<string, unknown>>) : [];
  for (const entry of data) {
    const caption =
      typeof entry.revised_prompt === "string" && entry.revised_prompt.trim()
        ? entry.revised_prompt.trim()
        : undefined;
    if (caption && !revisedPrompt) revisedPrompt = caption;
    if (typeof entry.b64_json === "string" && entry.b64_json.trim()) {
      images.push({
        mimeType: "image/png",
        dataBase64: entry.b64_json.trim(),
        ...(caption ? { caption } : {}),
      });
    } else if (typeof entry.url === "string" && entry.url.trim()) {
      const parsedData = parseDataUrlImage(entry.url.trim());
      if (parsedData) {
        images.push({ ...parsedData, ...(caption ? { caption } : {}) });
      } else if (/^https?:\/\//i.test(entry.url.trim())) {
        imageUrls.push(entry.url.trim());
      }
    }
  }
  return {
    images,
    imageUrls,
    ...(revisedPrompt ? { revisedPrompt } : {}),
  };
}
