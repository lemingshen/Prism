/**
 * Read & Write Agent Approval Policy (Ask vs. Auto-Execute).
 *
 * Pure TypeScript — zero Zotero/DOM dependencies, 100% unit-testable in Vitest.
 * Operations are categorized into **Read** (library/paper reading & web/academic search,
 * defaulting to `"auto"`) and **Write** (Zotero mutations, defaulting safely to `"ask"`).
 * Users can configure approval independently for Read vs. Write categories or fine-tune
 * individual operations, and External MCP servers expose the same Read/Write split.
 */

import type {
  AgentApprovalCategory,
  AgentApprovalOperation,
  AgentApprovalPolicyConfig,
  AgentCategoryApprovalState,
  AgentOperationExecutionMode,
  AgentReadApprovalOperation,
  AgentWriteApprovalOperation,
  McpSafetyPolicy,
} from "./types";

export const AGENT_READ_OPERATIONS: readonly AgentReadApprovalOperation[] = [
  "read_library",
  "web_lookup",
] as const;

export const AGENT_WRITE_OPERATIONS: readonly AgentWriteApprovalOperation[] = [
  "import_paper",
  "create_annotations",
  "manage_tags",
  "assign_collections",
  "update_metadata",
  "create_note",
  "edit_note",
] as const;

export const AGENT_APPROVAL_OPERATIONS: readonly AgentApprovalOperation[] = [
  ...AGENT_READ_OPERATIONS,
  ...AGENT_WRITE_OPERATIONS,
] as const;

const READ_OPERATION_SET = new Set<AgentApprovalOperation>(AGENT_READ_OPERATIONS);

export const BUILTIN_READ_TOOL_OPERATION_MAP: Readonly<Record<string, AgentReadApprovalOperation>> =
  {
    get_active_paper_metadata: "read_library",
    read_paper_pages: "read_library",
    view_paper_pages: "read_library",
    search_library_papers: "read_library",
    get_paper_notes: "read_library",
    get_paper_annotations: "read_library",
    search_annotations: "read_library",
    search_library_metadata: "read_library",
    search_library_fulltext: "read_library",
    semantic_search_library: "read_library",
    list_library_taxonomy: "read_library",
    inspect_library_metadata_issues: "read_library",
    read_note_content: "read_library",
    load_skill: "read_library",
    fetch_web_url: "web_lookup",
    web_search: "web_lookup",
    search_academic_papers: "web_lookup",
    generate_image: "web_lookup",
  };

export const DEFAULT_AGENT_APPROVAL_POLICY: AgentApprovalPolicyConfig = {
  read_library: "auto",
  web_lookup: "auto",
  import_paper: "ask",
  create_annotations: "ask",
  manage_tags: "ask",
  assign_collections: "ask",
  update_metadata: "ask",
  create_note: "ask",
  edit_note: "ask",
};

export const VALID_MCP_SAFETY_POLICIES: readonly McpSafetyPolicy[] = [
  "ask",
  "auto-read",
  "auto-write",
  "trusted",
] as const;

export interface ReadWriteApprovalModes {
  read: AgentOperationExecutionMode;
  write: AgentOperationExecutionMode;
}

export function getBuiltinReadOperationForTool(
  toolName: string,
  args?: Record<string, unknown>,
): AgentReadApprovalOperation | null {
  if (toolName === "inspect_library_metadata_issues" && args?.lookupExternal === true) {
    return "web_lookup";
  }
  return BUILTIN_READ_TOOL_OPERATION_MAP[toolName] ?? null;
}

export function getAgentOperationCategory(
  operation: AgentApprovalOperation,
): AgentApprovalCategory {
  return READ_OPERATION_SET.has(operation) ? "read" : "write";
}

export function getCategoryOperations(
  category: AgentApprovalCategory,
): readonly AgentApprovalOperation[] {
  return category === "read" ? AGENT_READ_OPERATIONS : AGENT_WRITE_OPERATIONS;
}

export function createCategoryAgentApprovalPolicy(
  readMode: AgentOperationExecutionMode,
  writeMode: AgentOperationExecutionMode,
): AgentApprovalPolicyConfig {
  const safeRead: AgentOperationExecutionMode = readMode === "ask" ? "ask" : "auto";
  const safeWrite: AgentOperationExecutionMode = writeMode === "auto" ? "auto" : "ask";
  return {
    read_library: safeRead,
    web_lookup: safeRead,
    import_paper: safeWrite,
    create_annotations: safeWrite,
    manage_tags: safeWrite,
    assign_collections: safeWrite,
    update_metadata: safeWrite,
    create_note: safeWrite,
    edit_note: safeWrite,
  };
}

export function createUniformAgentApprovalPolicy(
  mode: AgentOperationExecutionMode,
): AgentApprovalPolicyConfig {
  const safeMode: AgentOperationExecutionMode = mode === "auto" ? "auto" : "ask";
  return createCategoryAgentApprovalPolicy(safeMode, safeMode);
}

export function sanitizeAgentApprovalPolicy(raw: unknown): AgentApprovalPolicyConfig {
  const result: AgentApprovalPolicyConfig = { ...DEFAULT_AGENT_APPROVAL_POLICY };
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return result;
  }
  const obj = raw as Record<string, unknown>;
  for (const op of AGENT_APPROVAL_OPERATIONS) {
    if (obj[op] === "auto" || obj[op] === "ask") {
      result[op] = obj[op];
    }
  }
  return result;
}

export function parseAgentApprovalPolicyPref(raw: unknown): AgentApprovalPolicyConfig {
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) {
      return { ...DEFAULT_AGENT_APPROVAL_POLICY };
    }
    try {
      return sanitizeAgentApprovalPolicy(JSON.parse(trimmed));
    } catch {
      return { ...DEFAULT_AGENT_APPROVAL_POLICY };
    }
  }
  return sanitizeAgentApprovalPolicy(raw);
}

export function shouldAutoExecuteOperation(
  policy: Partial<AgentApprovalPolicyConfig> | undefined,
  operation: AgentApprovalOperation,
): boolean {
  const mode = policy?.[operation] ?? DEFAULT_AGENT_APPROVAL_POLICY[operation];
  return mode === "auto";
}

export function getCategoryApprovalState(
  policy: Partial<AgentApprovalPolicyConfig> | undefined,
  category: AgentApprovalCategory,
): AgentCategoryApprovalState {
  const ops = getCategoryOperations(category);
  let autoCount = 0;
  for (const op of ops) {
    if (shouldAutoExecuteOperation(policy, op)) {
      autoCount += 1;
    }
  }
  if (autoCount === 0) return "ask";
  if (autoCount === ops.length) return "auto";
  return "mixed";
}

export function setCategoryApprovalMode(
  policy: Partial<AgentApprovalPolicyConfig> | undefined,
  category: AgentApprovalCategory,
  mode: AgentOperationExecutionMode,
): AgentApprovalPolicyConfig {
  const next = sanitizeAgentApprovalPolicy(policy);
  const safeMode: AgentOperationExecutionMode = mode === "auto" ? "auto" : "ask";
  for (const op of getCategoryOperations(category)) {
    next[op] = safeMode;
  }
  return next;
}

export function countAutoExecuteOperations(
  policy: Partial<AgentApprovalPolicyConfig> | undefined,
  category?: AgentApprovalCategory,
): number {
  const ops = category ? getCategoryOperations(category) : AGENT_APPROVAL_OPERATIONS;
  let count = 0;
  for (const op of ops) {
    if (shouldAutoExecuteOperation(policy, op)) {
      count += 1;
    }
  }
  return count;
}

export function decomposeMcpSafetyPolicy(policy: McpSafetyPolicy): ReadWriteApprovalModes {
  switch (policy) {
    case "trusted":
      return { read: "auto", write: "auto" };
    case "auto-read":
      return { read: "auto", write: "ask" };
    case "auto-write":
      return { read: "ask", write: "auto" };
    case "ask":
    default:
      return { read: "ask", write: "ask" };
  }
}

export function composeMcpSafetyPolicy(
  read: AgentOperationExecutionMode,
  write: AgentOperationExecutionMode,
): McpSafetyPolicy {
  if (read === "auto" && write === "auto") return "trusted";
  if (read === "auto" && write === "ask") return "auto-read";
  if (read === "ask" && write === "auto") return "auto-write";
  return "ask";
}

export function doesMcpToolRequireApproval(
  policy: McpSafetyPolicy,
  readOnlyHint?: boolean,
): boolean {
  const modes = decomposeMcpSafetyPolicy(policy);
  return readOnlyHint ? modes.read !== "auto" : modes.write !== "auto";
}
