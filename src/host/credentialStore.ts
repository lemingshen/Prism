import { logger } from "./logger";

const LOGIN_CONFIG = {
  provider: {
    origin: "chrome://prism-providers",
    realm: "Prism API Key",
  },
  mcp: {
    origin: "chrome://prism-mcp",
    realm: "Prism MCP Auth Token",
  },
  mcpOAuth: {
    origin: "chrome://prism-mcp-oauth",
    realm: "Prism MCP OAuth Credentials",
  },
  websearch: {
    origin: "chrome://prism-websearch",
    realm: "Prism Web Search API Key",
  },
  codeBridge: {
    origin: "chrome://prism-code-bridge",
    realm: "Prism GitHub Personal Access Token",
  },
  translation: {
    origin: "chrome://prism-translation",
    realm: "Prism Translation API Key",
  },
} as const;

export type SecretNamespace = keyof typeof LOGIN_CONFIG;

const ALL_NAMESPACES = Object.keys(LOGIN_CONFIG) as SecretNamespace[];

interface NsLoginInfo {
  origin?: string;
  hostname?: string;
  httpRealm: string | null;
  username: string;
  password: string;
}

interface ServicesLoginsLike {
  findLogins?: (
    origin: string,
    formSubmitURL: string | null,
    httpRealm: string | null,
  ) => NsLoginInfo[];
  searchLoginsAsync?: (matchData: unknown) => Promise<NsLoginInfo[]>;
  addLoginAsync?: (loginInfo: NsLoginInfo) => Promise<NsLoginInfo>;
  addLogin?: (loginInfo: NsLoginInfo) => void;
  modifyLoginAsync?: (oldLoginInfo: NsLoginInfo, newLoginInfo: NsLoginInfo) => Promise<unknown>;
  modifyLogin?: (oldLoginInfo: NsLoginInfo, newLoginInfo: NsLoginInfo) => void;
  removeLoginAsync?: (loginInfo: NsLoginInfo) => Promise<unknown>;
  removeLogin?: (loginInfo: NsLoginInfo) => void;
}

function getLoginManager(): ServicesLoginsLike {
  const logins = (
    globalThis as unknown as { Services?: { logins?: ServicesLoginsLike } }
  ).Services?.logins;
  if (!logins) {
    throw new Error("Zotero Services.logins is unavailable in this environment.");
  }
  return logins;
}

function createPropertyBag(origin: string, httpRealm: string): unknown | null {
  try {
    const comps = (
      globalThis as unknown as {
        Components?: {
          classes?: Record<string, { createInstance: (iface: unknown) => unknown }>;
          interfaces?: { nsIWritablePropertyBag2?: unknown };
        };
      }
    ).Components;
    const bagCtor = comps?.classes?.["@mozilla.org/hash-property-bag;1"];
    const iface = comps?.interfaces?.nsIWritablePropertyBag2;
    if (!bagCtor || !iface) return null;
    const bag = bagCtor.createInstance(iface) as {
      setPropertyAsAString?: (name: string, val: string) => void;
    };
    bag.setPropertyAsAString?.("origin", origin);
    bag.setPropertyAsAString?.("httpRealm", httpRealm);
    return bag;
  } catch {
    return null;
  }
}

/**
 * Queries stored logins asynchronously across Zotero 7–11:
 * - Zotero 11 (Firefox 153) removed sync `findLogins()` and requires `searchLoginsAsync({ origin, httpRealm })`.
 * - Older Firefox ESR 115 (Zotero 7) may expect an `nsIWritablePropertyBag2` or `findLogins()`.
 */
async function searchNamespaceLoginsAsync(namespace: SecretNamespace): Promise<NsLoginInfo[]> {
  const cfg = LOGIN_CONFIG[namespace];
  const manager = getLoginManager();

  if (typeof manager.searchLoginsAsync === "function") {
    try {
      const results = await manager.searchLoginsAsync({
        origin: cfg.origin,
        httpRealm: cfg.realm,
      });
      if (Array.isArray(results)) {
        return results;
      }
    } catch (plainErr) {
      const bag = createPropertyBag(cfg.origin, cfg.realm);
      if (bag) {
        try {
          const results = await manager.searchLoginsAsync(bag);
          if (Array.isArray(results)) {
            return results;
          }
        } catch {
          // Fall through to legacy findLogins if available
        }
      }
      if (typeof manager.findLogins !== "function") {
        throw plainErr;
      }
    }
  }

  if (typeof manager.findLogins === "function") {
    return manager.findLogins(cfg.origin, null, cfg.realm);
  }

  return [];
}

function createLoginInfo(
  namespace: SecretNamespace,
  entryId: string,
  secret: string,
): NsLoginInfo {
  const cfg = LOGIN_CONFIG[namespace];
  const comps = (
    globalThis as unknown as {
      Components?: {
        Constructor?: new (
          contractId: string,
          iface: unknown,
          initializer: string,
        ) => new (
          origin: string,
          formSubmitURL: string | null,
          httpRealm: string | null,
          username: string,
          password: string,
          usernameField: string,
          passwordField: string,
        ) => NsLoginInfo;
        interfaces?: { nsILoginInfo?: unknown };
      };
    }
  ).Components;

  if (comps?.Constructor && comps?.interfaces?.nsILoginInfo) {
    const NsLoginInfoCtor = new comps.Constructor(
      "@mozilla.org/login-manager/loginInfo;1",
      comps.interfaces.nsILoginInfo,
      "init",
    );
    return new NsLoginInfoCtor(cfg.origin, null, cfg.realm, entryId, secret, "", "");
  }

  return {
    origin: cfg.origin,
    httpRealm: cfg.realm,
    username: entryId,
    password: secret,
  };
}

interface NamespaceLoginCache {
  secretsByUsername: Map<string, string>;
  loadedFromAsync: boolean;
}

const namespaceLoginCache: Partial<Record<SecretNamespace, NamespaceLoginCache>> = {};
const inflightRefresh: Partial<Record<SecretNamespace, Promise<Map<string, string>>>> = {};
const pendingWrites: Partial<Record<SecretNamespace, Promise<void>>> = {};
let syncFindLoginsUnsupported = false;

function ensureCacheMap(namespace: SecretNamespace): Map<string, string> {
  const existing = namespaceLoginCache[namespace];
  if (existing) return existing.secretsByUsername;
  const fresh = new Map<string, string>();
  namespaceLoginCache[namespace] = { secretsByUsername: fresh, loadedFromAsync: false };
  return fresh;
}

async function refreshNamespaceAsync(namespace: SecretNamespace): Promise<Map<string, string>> {
  const inFlight = inflightRefresh[namespace];
  if (inFlight) return inFlight;

  const task = (async () => {
    try {
      const logins = await searchNamespaceLoginsAsync(namespace);
      const map = new Map<string, string>();
      for (const entry of logins) {
        if (entry?.username && typeof entry.password === "string") {
          map.set(entry.username, entry.password);
        }
      }
      namespaceLoginCache[namespace] = { secretsByUsername: map, loadedFromAsync: true };
      return map;
    } catch (err) {
      logger.error(err, `Failed to load Services.logins for Prism ${namespace} secrets`);
      return ensureCacheMap(namespace);
    } finally {
      delete inflightRefresh[namespace];
    }
  })();

  inflightRefresh[namespace] = task;
  return task;
}

function getNamespaceSecretsSync(namespace: SecretNamespace): Map<string, string> | null {
  const cached = namespaceLoginCache[namespace];
  if (cached) {
    return cached.secretsByUsername;
  }

  // On Zotero 7–10, allow lazy synchronous lookup if init() has not run yet.
  // On Zotero 11 (Firefox 153), `findLogins()` throws or is absent; detect once and preload async.
  if (!syncFindLoginsUnsupported) {
    try {
      const manager = getLoginManager();
      if (typeof manager.findLogins === "function") {
        const cfg = LOGIN_CONFIG[namespace];
        const logins = manager.findLogins(cfg.origin, null, cfg.realm);
        const map = new Map<string, string>();
        for (const entry of logins) {
          if (entry?.username && typeof entry.password === "string") {
            map.set(entry.username, entry.password);
          }
        }
        namespaceLoginCache[namespace] = { secretsByUsername: map, loadedFromAsync: false };
        return map;
      }
      syncFindLoginsUnsupported = true;
    } catch {
      syncFindLoginsUnsupported = true;
    }
  }

  void refreshNamespaceAsync(namespace);
  return null;
}

async function findEntryAsync(
  namespace: SecretNamespace,
  entryId: string,
): Promise<NsLoginInfo | null> {
  try {
    const logins = await searchNamespaceLoginsAsync(namespace);
    return logins.find((entry) => entry?.username === entryId) ?? null;
  } catch (err) {
    logger.error(err, `Failed to query Services.logins for Prism ${namespace} secret`);
    return null;
  }
}

function enqueueNamespaceWrite(
  namespace: SecretNamespace,
  work: () => Promise<void>,
): Promise<void> {
  const prev = pendingWrites[namespace] ?? Promise.resolve();
  const next = prev.catch(() => undefined).then(work);
  pendingWrites[namespace] = next;
  void next.finally(() => {
    if (pendingWrites[namespace] === next) {
      delete pendingWrites[namespace];
    }
  });
  return next;
}

/**
 * Local-only credential store backed by Zotero's Mozilla Login Manager (`Services.logins`).
 *
 * Compatible with Zotero 7–10 and Zotero 11 (Firefox 153), where synchronous login methods
 * (`findLogins`, `addLogin`, `modifyLogin`, `removeLogin`) were removed in favor of
 * `searchLoginsAsync`, `addLoginAsync`, `modifyLoginAsync`, and `removeLoginAsync`.
 * Call `await credentialStore.init()` during plugin startup to warm all namespaces into the
 * local in-memory cache so synchronous reads never hit removed Login Manager APIs.
 */
export const credentialStore = {
  async init(): Promise<void> {
    await Promise.all(ALL_NAMESPACES.map((ns) => refreshNamespaceAsync(ns)));
  },

  async ensureNamespaceLoaded(namespace: SecretNamespace): Promise<void> {
    if (namespaceLoginCache[namespace]?.loadedFromAsync) {
      return;
    }
    await refreshNamespaceAsync(namespace);
  },

  /** Resets in-memory cache (for unit tests or clean shutdown). */
  resetCache(): void {
    for (const ns of ALL_NAMESPACES) {
      delete namespaceLoginCache[ns];
      delete inflightRefresh[ns];
      delete pendingWrites[ns];
    }
    syncFindLoginsUnsupported = false;
  },

  getSecret(namespace: SecretNamespace, entryId: string): string {
    const cached = getNamespaceSecretsSync(namespace);
    return cached?.get(entryId) ?? "";
  },

  async getSecretAsync(namespace: SecretNamespace, entryId: string): Promise<string> {
    await this.ensureNamespaceLoaded(namespace);
    return namespaceLoginCache[namespace]?.secretsByUsername.get(entryId) ?? "";
  },

  hasSecret(namespace: SecretNamespace, entryId: string): boolean {
    const secret = this.getSecret(namespace, entryId);
    return secret.length > 0;
  },

  async setSecret(namespace: SecretNamespace, entryId: string, secret: string): Promise<void> {
    const trimmed = secret.trim();
    if (!trimmed) {
      await this.deleteSecret(namespace, entryId);
      return;
    }

    // Update live in-memory cache immediately so sync readers never observe stale values
    ensureCacheMap(namespace).set(entryId, trimmed);

    await enqueueNamespaceWrite(namespace, async () => {
      const manager = getLoginManager();
      const existing = await findEntryAsync(namespace, entryId);
      const nextLogin = createLoginInfo(namespace, entryId, trimmed);

      if (!existing) {
        if (typeof manager.addLoginAsync === "function") {
          await manager.addLoginAsync(nextLogin);
        } else if (typeof manager.addLogin === "function") {
          manager.addLogin(nextLogin);
        } else {
          throw new Error("Services.logins.addLoginAsync is unavailable in this environment.");
        }
      } else if (typeof manager.modifyLoginAsync === "function") {
        await manager.modifyLoginAsync(existing, nextLogin);
      } else if (typeof manager.modifyLogin === "function") {
        manager.modifyLogin(existing, nextLogin);
      } else {
        throw new Error("Services.logins.modifyLoginAsync is unavailable in this environment.");
      }
    });
  },

  deleteSecret(namespace: SecretNamespace, entryId: string): Promise<void> {
    // Update live in-memory cache immediately so sync readers reflect removal right away
    namespaceLoginCache[namespace]?.secretsByUsername.delete(entryId);

    return enqueueNamespaceWrite(namespace, async () => {
      const existing = await findEntryAsync(namespace, entryId);
      if (!existing) {
        return;
      }
      try {
        const manager = getLoginManager();
        if (typeof manager.removeLoginAsync === "function") {
          await manager.removeLoginAsync(existing);
        } else if (typeof manager.removeLogin === "function") {
          manager.removeLogin(existing);
        }
      } catch (err) {
        logger.error(err, `Failed to remove ${namespace} secret from Services.logins`);
      }
    });
  },

  getApiKey(profileId: string): string {
    return this.getSecret("provider", profileId);
  },

  async getApiKeyAsync(profileId: string): Promise<string> {
    return this.getSecretAsync("provider", profileId);
  },

  hasApiKey(profileId: string): boolean {
    return this.hasSecret("provider", profileId);
  },

  async setApiKey(profileId: string, apiKey: string): Promise<void> {
    await this.setSecret("provider", profileId, apiKey);
  },

  deleteApiKey(profileId: string): Promise<void> {
    return this.deleteSecret("provider", profileId);
  },
};
