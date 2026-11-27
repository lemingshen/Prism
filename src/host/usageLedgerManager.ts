/**
 * Device-Local Usage & Estimated Spend Ledger Manager (Epic 14: FR-14.1 & NFR-6).
 *
 * - Persists lightweight numerical usage entries exclusively inside
 *   `<ZoteroProfileDir>/prism-cache/usage-ledger.v1.json` (device-local, NEVER synced
 *   via WebDAV / Zotero Sync, NEVER stores prompt or paper text or API credentials).
 * - Exposes live `SpendDashboardSnapshot` updates to Sidebar (Monthly Soft Spend Alert)
 *   and Settings (Today / Last 7 Days / This Month dashboard).
 */

import {
  lookupModelContextWindow,
  resolveApiStyle,
  resolveModelCapabilities,
} from "../core/providers/catalog";
import {
  appendUsageLedgerEntry,
  buildUsageLedgerEntry,
  clampMonthlySpendAlertUsd,
  createEmptyUsageLedger,
  parseUsageLedger,
  summarizeUsageLedger,
} from "../core/spendTracker";
import type {
  ProviderProfile,
  SpendDashboardSnapshot,
  TokenUsage,
  UsageLedgerData,
  UsageLedgerKind,
} from "../core/types";
import { getPref, setPref } from "../utils/prefs";
import { logger } from "./logger";
import { getLocalProfileDir } from "./zoteroDbHelpers";

const LEDGER_FILENAME = "usage-ledger.v1.json";

interface GlobalIoUtils {
  readUTF8: (path: string) => Promise<string>;
  writeUTF8: (path: string, data: string) => Promise<number>;
  exists: (path: string) => Promise<boolean>;
  makeDirectory: (
    path: string,
    options?: { ignoreExisting?: boolean; createAncestors?: boolean },
  ) => Promise<void>;
  remove: (path: string, options?: { ignoreAbsent?: boolean }) => Promise<void>;
}

interface GlobalPathUtils {
  join: (...parts: string[]) => string;
}

function getIoUtils(): GlobalIoUtils | null {
  return (globalThis as unknown as { IOUtils?: GlobalIoUtils }).IOUtils ?? null;
}

function getPathUtils(): GlobalPathUtils | null {
  return (globalThis as unknown as { PathUtils?: GlobalPathUtils }).PathUtils ?? null;
}

class UsageLedgerManager {
  private ledger: UsageLedgerData | null = null;
  private loadPromise: Promise<UsageLedgerData> | null = null;
  private persistTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly listeners = new Set<(snapshot: SpendDashboardSnapshot) => void>();

  private getLedgerPath(): string | null {
    const pathUtils = getPathUtils();
    const profileDir = getLocalProfileDir();
    if (!pathUtils || !profileDir) return null;
    return pathUtils.join(profileDir, "prism-cache", LEDGER_FILENAME);
  }

  public getMonthlyAlertUsd(): number {
    return clampMonthlySpendAlertUsd(getPref<string | number>("monthlySpendAlertUsd", "0"));
  }

  public setMonthlyAlertUsd(raw: number): SpendDashboardSnapshot {
    const clamped = clampMonthlySpendAlertUsd(raw);
    setPref("monthlySpendAlertUsd", String(clamped));
    const snapshot = this.getSnapshotSync();
    this.emit(snapshot);
    return snapshot;
  }

  public subscribe(listener: (snapshot: SpendDashboardSnapshot) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(snapshot: SpendDashboardSnapshot): void {
    for (const listener of this.listeners) {
      try {
        listener(snapshot);
      } catch {
        // Ignore subscriber error
      }
    }
  }

  private async ensureLoaded(): Promise<UsageLedgerData> {
    if (this.ledger) return this.ledger;
    if (this.loadPromise) return this.loadPromise;

    this.loadPromise = (async () => {
      const io = getIoUtils();
      const filePath = this.getLedgerPath();
      if (io && filePath) {
        try {
          if (await io.exists(filePath)) {
            const raw = await io.readUTF8(filePath);
            this.ledger = parseUsageLedger(JSON.parse(raw));
            return this.ledger;
          }
        } catch (err) {
          logger.debug(`Failed loading usage ledger, starting fresh: ${String(err)}`);
        }
      }
      this.ledger = createEmptyUsageLedger();
      return this.ledger;
    })();

    try {
      return await this.loadPromise;
    } finally {
      this.loadPromise = null;
    }
  }

  private schedulePersist(): void {
    if (this.persistTimer !== null) {
      clearTimeout(this.persistTimer);
    }
    this.persistTimer = setTimeout(() => {
      this.persistTimer = null;
      void this.persistNow();
    }, 500);
  }

  private async persistNow(): Promise<void> {
    const io = getIoUtils();
    const pathUtils = getPathUtils();
    const profileDir = getLocalProfileDir();
    const filePath = this.getLedgerPath();
    if (!io || !pathUtils || !profileDir || !filePath || !this.ledger) return;
    try {
      await io.makeDirectory(pathUtils.join(profileDir, "prism-cache"), {
        ignoreExisting: true,
        createAncestors: true,
      });
      await io.writeUTF8(filePath, JSON.stringify(this.ledger));
    } catch (err) {
      logger.debug(`Failed persisting local usage ledger: ${String(err)}`);
    }
  }

  public getSnapshotSync(): SpendDashboardSnapshot {
    const data = this.ledger ?? createEmptyUsageLedger();
    return summarizeUsageLedger(data, {
      monthlyAlertUsd: this.getMonthlyAlertUsd(),
    });
  }

  public async getDashboardSnapshot(): Promise<SpendDashboardSnapshot> {
    const data = await this.ensureLoaded();
    return summarizeUsageLedger(data, {
      monthlyAlertUsd: this.getMonthlyAlertUsd(),
    });
  }

  /**
   * Records a lightweight per-turn / per-batch token & cost entry (strictly zero text/secrets).
   */
  public async recordUsage(params: {
    profile: ProviderProfile;
    usage?: TokenUsage | null;
    inputTokens?: number;
    outputTokens?: number;
    kind?: UsageLedgerKind;
  }): Promise<SpendDashboardSnapshot | null> {
    const inputTokens = params.usage?.inputTokens ?? params.inputTokens ?? 0;
    const outputTokens = params.usage?.outputTokens ?? params.outputTokens ?? 0;
    const cacheReadTokens = params.usage?.cacheReadTokens ?? 0;
    const cacheWriteTokens = params.usage?.cacheWriteTokens ?? 0;

    if (inputTokens <= 0 && outputTokens <= 0) {
      return null;
    }

    const apiStyle = resolveApiStyle(params.profile.category, params.profile.apiStyle);
    const caps = resolveModelCapabilities(
      params.profile.category,
      apiStyle,
      params.profile.model,
      params.profile.reasoningEffortsOverride,
      params.profile.baseUrl,
      params.profile.capabilitiesOverride,
      lookupModelContextWindow(params.profile.modelContextWindows, params.profile.model),
    );

    const entry = buildUsageLedgerEntry({
      providerId: params.profile.id,
      providerName: params.profile.name,
      model: params.profile.model,
      inputTokens,
      outputTokens,
      cacheReadTokens,
      cacheWriteTokens,
      estimatedCostUsd: params.usage?.estimatedCostUsd,
      kind: params.kind ?? "chat",
      capabilities: caps,
      cacheBreakdown: {
        apiStyle,
        category: params.profile.category,
        model: params.profile.model,
        cacheReadTokens,
        cacheWriteTokens,
      },
    });

    if (!entry) return null;

    const current = await this.ensureLoaded();
    this.ledger = appendUsageLedgerEntry(current, entry);
    this.schedulePersist();

    const snapshot = summarizeUsageLedger(this.ledger, {
      monthlyAlertUsd: this.getMonthlyAlertUsd(),
    });
    this.emit(snapshot);
    return snapshot;
  }

  public async resetStats(): Promise<SpendDashboardSnapshot> {
    if (this.persistTimer !== null) {
      clearTimeout(this.persistTimer);
      this.persistTimer = null;
    }
    this.ledger = createEmptyUsageLedger();
    const io = getIoUtils();
    const filePath = this.getLedgerPath();
    if (io && filePath) {
      await io.remove(filePath, { ignoreAbsent: true }).catch(() => {});
    }
    const snapshot = summarizeUsageLedger(this.ledger, {
      monthlyAlertUsd: this.getMonthlyAlertUsd(),
    });
    this.emit(snapshot);
    return snapshot;
  }

  public destroy(): void {
    if (this.persistTimer !== null) {
      clearTimeout(this.persistTimer);
      this.persistTimer = null;
      void this.persistNow();
    }
    this.listeners.clear();
  }
}

export const usageLedgerManager = new UsageLedgerManager();
