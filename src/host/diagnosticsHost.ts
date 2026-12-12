/**
 * Live Zotero Host Diagnostics Report Collector (Epic 50: FR-50.4).
 * Gathers live non-sensitive configuration, capability, cache, Better Notes / Note Editor,
 * Semantic Index, MCP, and Privacy Guardrail rule counts and formats them via
 * `buildDiagnosticsMarkdownReport` (100% secret-redacted).
 */

import { buildDiagnosticsMarkdownReport } from "../core/diagnosticsReport";
import { getRemoteFileCacheStats } from "../core/providers/fileUpload";
import type {
  DiagnosticsReportSnapshot,
  ResearchPersonaConfig,
  StorageMode,
  UiLocalePreference,
} from "../core/types";
import { mcpClientManager } from "./mcpClientManager";
import { inboundMcpServer } from "./mcpServer";
import { getPrivacyGuardConfig } from "./privacyGuardHost";
import { providerStore } from "./providerStore";
import { semanticIndexManager } from "./semanticIndexManager";

interface BetterNotesProbe {
  data?: {
    version?: string;
    workspace?: {
      mainId?: number;
      window?: Window | null;
    };
  };
  version?: string;
}

function probeBetterNotesAndNoteEditor(win?: Window | null): {
  installed: boolean;
  version?: string;
  activeNoteEditorOpen: boolean;
} {
  let installed = false;
  let version: string | undefined;
  let activeNoteEditorOpen = false;

  try {
    const bn =
      typeof Zotero !== "undefined"
        ? (Zotero as unknown as { BetterNotes?: BetterNotesProbe }).BetterNotes
        : undefined;
    if (bn && typeof bn === "object") {
      installed = true;
      const rawVer = bn.version ?? bn.data?.version;
      if (typeof rawVer === "string" && rawVer.trim()) {
        version = rawVer.trim();
      }
      if (bn.data?.workspace?.window) {
        activeNoteEditorOpen = true;
      }
    }

    const inspectDoc = (doc: Document | null | undefined, depth = 0): boolean => {
      if (!doc || depth > 2) return false;
      try {
        if (doc.querySelector(".ProseMirror, .primary-editor .ProseMirror")) {
          return true;
        }
        const frames = doc.querySelectorAll<HTMLIFrameElement>(
          "iframe, browser[type='content']",
        );
        for (let i = 0; i < Math.min(frames.length, 16); i += 1) {
          try {
            const fDoc = frames[i]?.contentDocument;
            if (fDoc && inspectDoc(fDoc, depth + 1)) {
              return true;
            }
          } catch {
            // Cross-origin or unloaded frame
          }
        }
      } catch {
        // Non-fatal
      }
      return false;
    };

    if (!activeNoteEditorOpen && win?.document) {
      activeNoteEditorOpen = inspectDoc(win.document);
    }
  } catch {
    // Non-fatal in non-Zotero environments
  }

  return { installed, version, activeNoteEditorOpen };
}

export function collectLiveDiagnosticsReport(options: {
  win?: Window | null;
  prismVersion: string;
  platform: "mac" | "win" | "linux";
  uiLocale: UiLocalePreference;
  resolvedUiLocale: string;
  zoteroLocale: string;
  storageMode: StorageMode;
  autoTaskRouting: boolean;
  autoCompactEnabled: boolean;
  autoCompactThresholdPct: number;
  enablePromptCaching: boolean;
  enableProviderNativeTools: boolean;
  excludeReferencesFromRag: boolean;
  researchPersona?: ResearchPersonaConfig;
}): DiagnosticsReportSnapshot {
  const zoteroVersion =
    typeof Zotero !== "undefined" && typeof Zotero.version === "string" && Zotero.version.trim()
      ? Zotero.version.trim()
      : "unknown";
  const platformLabel =
    options.platform === "mac" ? "macOS" : options.platform === "win" ? "Windows" : "Linux";

  const inboundStatus = inboundMcpServer.getStatus();
  let semanticStatus = null;
  try {
    semanticStatus = semanticIndexManager.getStatusSync();
  } catch {
    // Non-fatal in uninitialized environments
  }

  return buildDiagnosticsMarkdownReport({
    prismVersion: options.prismVersion,
    zoteroVersion,
    platform: platformLabel,
    uiLocale: options.uiLocale,
    resolvedUiLocale: options.resolvedUiLocale,
    zoteroLocale: options.zoteroLocale,
    storageMode: options.storageMode,
    providers: providerStore.listSummaries(),
    activeProviderId: providerStore.getActiveProviderId(),
    effortByProvider: providerStore.getEffortByProvider(),
    taskRouting: providerStore.getTaskRouting(),
    autoTaskRouting: options.autoTaskRouting,
    autoCompactEnabled: options.autoCompactEnabled,
    autoCompactThresholdPct: options.autoCompactThresholdPct,
    enablePromptCaching: options.enablePromptCaching,
    enableProviderNativeTools: options.enableProviderNativeTools,
    excludeReferencesFromRag: options.excludeReferencesFromRag,
    researchPersona: options.researchPersona,
    fileCacheStats: getRemoteFileCacheStats(),
    betterNotesStatus: probeBetterNotesAndNoteEditor(options.win),
    semanticIndexStatus: semanticStatus,
    inboundMcp: {
      mode: inboundStatus.mode,
      running: inboundStatus.listening,
      endpointPath: inboundStatus.endpointUrl,
    },
    externalMcpServers: mcpClientManager.listServers(),
    privacyGuard: getPrivacyGuardConfig(),
  });
}
