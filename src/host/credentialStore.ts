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

interface NsLoginInfo {
  origin?: string;
  hostname?: string;
  httpRealm: string | null;
  username: string;
  password: string;
}

interface ServicesLoginsLike {
  findLogins(origin: string, formSubmitURL: string | null, httpRealm: string | null): NsLoginInfo[];
  addLoginAsync(loginInfo: NsLoginInfo): Promise<NsLoginInfo>;
  modifyLogin(oldLoginInfo: NsLoginInfo, newLoginInfo: NsLoginInfo): void;
  removeLogin(loginInfo: NsLoginInfo): void;
}

function getLoginManager(): ServicesLoginsLike {
  const logins = (Services as unknown as { logins?: ServicesLoginsLike })?.logins;
  if (!logins) {
    throw new Error("Zotero Services.logins is unavailable in this environment.");
  }
  return logins;
}

function createLoginInfo(
  namespace: SecretNamespace,
  entryId: string,
  secret: string,
): NsLoginInfo {
  const cfg = LOGIN_CONFIG[namespace];
  const ConstructorCtor = (
    Components as unknown as {
      Constructor: new (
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
      interfaces: { nsILoginInfo: unknown };
    }
  ).Constructor;

  const NsLoginInfoCtor = new ConstructorCtor(
    "@mozilla.org/login-manager/loginInfo;1",
    Components.interfaces.nsILoginInfo,
    "init",
  );
  return new NsLoginInfoCtor(cfg.origin, null, cfg.realm, entryId, secret, "", "");
}

const LOGIN_CACHE_TTL_MS = 30_000;

interface NamespaceLoginCache {
  fetchedAt: number;
  secretsByUsername: Map<string, string>;
}

const namespaceLoginCache: Partial<Record<SecretNamespace, NamespaceLoginCache>> = {};

function invalidateNamespaceCache(namespace: SecretNamespace): void {
  delete namespaceLoginCache[namespace];
}

function getNamespaceSecrets(namespace: SecretNamespace): Map<string, string> | null {
  const now = Date.now();
  const cached = namespaceLoginCache[namespace];
  if (cached && now - cached.fetchedAt < LOGIN_CACHE_TTL_MS) {
    return cached.secretsByUsername;
  }
  const cfg = LOGIN_CONFIG[namespace];
  try {
    const logins = getLoginManager().findLogins(cfg.origin, null, cfg.realm);
    const map = new Map<string, string>();
    for (const entry of logins) {
      if (entry?.username && typeof entry.password === "string") {
        map.set(entry.username, entry.password);
      }
    }
    namespaceLoginCache[namespace] = { fetchedAt: now, secretsByUsername: map };
    return map;
  } catch (err) {
    logger.error(err, `Failed to query Services.logins for Prism ${namespace} secret`);
    return null;
  }
}

function findEntry(namespace: SecretNamespace, entryId: string): NsLoginInfo | null {
  const cfg = LOGIN_CONFIG[namespace];
  try {
    const logins = getLoginManager().findLogins(cfg.origin, null, cfg.realm);
    return logins.find((entry) => entry.username === entryId) ?? null;
  } catch (err) {
    logger.error(err, `Failed to query Services.logins for Prism ${namespace} secret`);
    return null;
  }
}

/**
 * Local-only credential store backed by Zotero's Mozilla Login Manager (`Services.logins`).
 * Satisfies FR-1.2: API keys and external MCP auth tokens are encrypted in the local Zotero
 * profile (`logins.json` + `key4.db`) and never written into prefs, notes, synced attachments,
 * or debug logs.
 */
export const credentialStore = {
  getSecret(namespace: SecretNamespace, entryId: string): string {
    const cached = getNamespaceSecrets(namespace);
    if (cached) {
      return cached.get(entryId) ?? "";
    }
    return findEntry(namespace, entryId)?.password ?? "";
  },

  hasSecret(namespace: SecretNamespace, entryId: string): boolean {
    const secret = this.getSecret(namespace, entryId);
    return secret.length > 0;
  },

  async setSecret(namespace: SecretNamespace, entryId: string, secret: string): Promise<void> {
    const trimmed = secret.trim();
    if (!trimmed) {
      this.deleteSecret(namespace, entryId);
      return;
    }

    const manager = getLoginManager();
    const existing = findEntry(namespace, entryId);
    const nextLogin = createLoginInfo(namespace, entryId, trimmed);

    if (!existing) {
      await manager.addLoginAsync(nextLogin);
    } else {
      manager.modifyLogin(existing, nextLogin);
    }
    invalidateNamespaceCache(namespace);
  },

  deleteSecret(namespace: SecretNamespace, entryId: string): void {
    const existing = findEntry(namespace, entryId);
    if (!existing) {
      invalidateNamespaceCache(namespace);
      return;
    }
    try {
      getLoginManager().removeLogin(existing);
    } catch (err) {
      logger.error(err, `Failed to remove ${namespace} secret from Services.logins`);
    } finally {
      invalidateNamespaceCache(namespace);
    }
  },

  getApiKey(profileId: string): string {
    return this.getSecret("provider", profileId);
  },

  hasApiKey(profileId: string): boolean {
    return this.hasSecret("provider", profileId);
  },

  async setApiKey(profileId: string, apiKey: string): Promise<void> {
    await this.setSecret("provider", profileId, apiKey);
  },

  deleteApiKey(profileId: string): void {
    this.deleteSecret("provider", profileId);
  },
};
