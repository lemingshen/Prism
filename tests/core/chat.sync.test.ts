import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  appendNode,
  createEmptySession,
  deleteSessionsFromStore,
  renameSessionInStore,
} from "../../src/core/chat/tree";
import { WORKSPACE_STORE_KEY, type ChatSession, type PaperChatStore } from "../../src/core/types";
import { chatSearchIndexManager } from "../../src/host/chatSearchIndexManager";
import {
  chatStoreManager,
  PRISM_CHAT_FILENAME,
  PRISM_CHAT_MEDIA_PREFIX,
  PRISM_CHAT_MEDIA_TAG,
  PRISM_CHAT_STORE_TAG,
  PRISM_WORKSPACE_TAG,
} from "../../src/host/chatStore";

/**
 * Pure TypeScript in-memory Zotero + IOUtils + PathUtils harness simulating two synced Zotero
 * devices (including Zotero "Download files as needed" on-demand remote file downloads, synced
 * child attachments/notes, and per-device local profile caches). Zero `node:*` imports.
 */
class MockFs {
  public readonly files = new Map<string, Uint8Array>();
  public readonly dirs = new Set<string>();

  private norm(path: string): string {
    return path.replace(/\/+/g, "/").replace(/\/$/, "") || "/";
  }

  public join(...parts: string[]): string {
    return this.norm(parts.filter(Boolean).join("/"));
  }

  public async makeDirectory(path: string): Promise<void> {
    const p = this.norm(path);
    const segs = p.split("/").filter(Boolean);
    let cur = "";
    for (const seg of segs) {
      cur += `/${seg}`;
      this.dirs.add(cur);
    }
  }

  public async exists(path: string): Promise<boolean> {
    const p = this.norm(path);
    return this.files.has(p) || this.dirs.has(p);
  }

  public async read(path: string): Promise<Uint8Array> {
    const p = this.norm(path);
    const data = this.files.get(p);
    if (!data) throw new Error(`ENOENT: ${p}`);
    return new Uint8Array(data);
  }

  public async write(path: string, data: Uint8Array): Promise<number> {
    const p = this.norm(path);
    const dir = p.slice(0, p.lastIndexOf("/"));
    if (dir) await this.makeDirectory(dir);
    this.files.set(p, new Uint8Array(data));
    return data.byteLength;
  }

  public async readUTF8(path: string): Promise<string> {
    const bytes = await this.read(path);
    return new TextDecoder().decode(bytes);
  }

  public async writeUTF8(path: string, text: string): Promise<number> {
    const bytes = new TextEncoder().encode(text);
    return this.write(path, bytes);
  }

  public async getChildren(path: string): Promise<string[]> {
    const prefix = `${this.norm(path)}/`;
    const out = new Set<string>();
    for (const f of this.files.keys()) {
      if (f.startsWith(prefix)) {
        const rest = f.slice(prefix.length);
        const first = rest.split("/")[0];
        if (first) out.add(`${prefix}${first}`);
      }
    }
    for (const d of this.dirs) {
      if (d.startsWith(prefix)) {
        const rest = d.slice(prefix.length);
        const first = rest.split("/")[0];
        if (first) out.add(`${prefix}${first}`);
      }
    }
    return Array.from(out).sort();
  }

  public async remove(
    path: string,
    options?: { ignoreAbsent?: boolean; recursive?: boolean },
  ): Promise<void> {
    const p = this.norm(path);
    const existed = this.files.has(p) || this.dirs.has(p);
    this.files.delete(p);
    this.dirs.delete(p);
    if (options?.recursive) {
      const prefix = `${p}/`;
      for (const f of Array.from(this.files.keys())) {
        if (f.startsWith(prefix)) this.files.delete(f);
      }
      for (const d of Array.from(this.dirs)) {
        if (d.startsWith(prefix)) this.dirs.delete(d);
      }
    }
    if (!existed && !options?.ignoreAbsent) {
      throw new Error(`ENOENT: ${p}`);
    }
  }
}

interface MockZoteroItem {
  id: number;
  key: string;
  itemType: string;
  libraryID: number;
  parentKey: string | null;
  deleted: boolean;
  dateAdded: string;
  attachmentLinkMode?: number;
  attachmentContentType?: string;
  attachmentFilename?: string;
  attachmentSyncState?: string | number;
  _attachmentSyncState?: number;
  attachmentSyncedModificationTime?: number;
  dbSyncState: number;
  dbTags: Set<string>;
  syncUploadMarked: boolean;
  updateSyncedCalledWith: boolean[];
  fields: Record<string, string>;
  tags: Set<string>;
  noteHtml: string;
  readonly parentItem: MockZoteroItem | null;
  getField: (name: string) => string;
  setField: (name: string, value: string) => void;
  hasTag: (tag: string) => boolean;
  addTag: (tag: string, type?: number) => void;
  isAttachment: () => boolean;
  isNote: () => boolean;
  isRegularItem: () => boolean;
  getNote: () => string;
  setNote: (html: string) => void;
  getAttachments: () => number[];
  getNotes: () => number[];
  getFilePathAsync: () => Promise<string | false>;
  saveTx: (options?: Record<string, unknown>) => Promise<number>;
  updateSynced: (synced: boolean) => Promise<void>;
}

class MockZoteroEnv {
  public readonly fs = new MockFs();
  public readonly items = new Map<number, MockZoteroItem>();
  /** Simulates remote Zotero / WebDAV cloud storage for "Download files as needed" mode. */
  public readonly remoteStorage = new Map<string, Uint8Array>();
  public allowRemoteDownload = true;
  public downloadCalls: number[] = [];
  public checkForUpdatedFilesCalls = 0;
  public updateSyncStatesCalls = 0;
  public profileDir = "/profile-device-a";
  public readonly dataDir = "/zotero-data";
  private nextId = 100;

  public createItem(opts: {
    itemType: string;
    key?: string;
    libraryID?: number;
    parentKey?: string | null;
    title?: string;
    dateAdded?: string;
    tags?: string[];
    attachmentLinkMode?: number;
    attachmentContentType?: string;
    attachmentFilename?: string;
    noteHtml?: string;
  }): MockZoteroItem {
    const id = this.nextId++;
    const key = opts.key ?? `KEY${id}`;
    const { items, fs, dataDir } = this;
    const item: MockZoteroItem = {
      id,
      key,
      itemType: opts.itemType,
      libraryID: opts.libraryID ?? 1,
      parentKey: opts.parentKey ?? null,
      deleted: false,
      dateAdded: opts.dateAdded ?? `2026-01-01 00:00:${String(id % 60).padStart(2, "0")}`,
      attachmentLinkMode: opts.attachmentLinkMode,
      attachmentContentType: opts.attachmentContentType,
      attachmentFilename: opts.attachmentFilename,
      _attachmentSyncState: 0,
      dbSyncState: 0,
      dbTags: new Set(opts.tags ?? []),
      get attachmentSyncState(): number {
        return this._attachmentSyncState ?? 0;
      },
      set attachmentSyncState(val: string | number) {
        const map: Record<string, number> = {
          to_upload: 0,
          to_download: 1,
          in_sync: 2,
          force_upload: 3,
          force_download: 4,
          in_conflict: 5,
        };
        const numeric = typeof val === "string" ? map[val.toLowerCase()] : val;
        if (typeof numeric !== "number") {
          throw new Error(`Invalid sync state '${String(val)}'`);
        }
        this._attachmentSyncState = numeric;
      },
      syncUploadMarked: false,
      updateSyncedCalledWith: [],
      fields: opts.title ? { title: opts.title } : {},
      tags: new Set(opts.tags ?? []),
      noteHtml: opts.noteHtml ?? "",
      get parentItem(): MockZoteroItem | null {
        if (!this.parentKey) return null;
        for (const candidate of items.values()) {
          if (!candidate.deleted && candidate.key === this.parentKey && candidate.libraryID === this.libraryID) {
            return candidate;
          }
        }
        return null;
      },
      getField(name: string) {
        return this.fields[name] ?? "";
      },
      setField(name: string, value: string) {
        this.fields[name] = value;
      },
      hasTag(tag: string) {
        return this.tags.has(tag);
      },
      addTag(tag: string) {
        this.tags.add(tag);
      },
      isAttachment() {
        return this.itemType === "attachment";
      },
      isNote() {
        return this.itemType === "note";
      },
      isRegularItem() {
        return this.itemType !== "attachment" && this.itemType !== "note";
      },
      getNote() {
        return this.noteHtml;
      },
      setNote(html: string) {
        this.noteHtml = html;
      },
      getAttachments() {
        const ids: number[] = [];
        for (const child of items.values()) {
          if (
            !child.deleted &&
            child.itemType === "attachment" &&
            child.parentKey === this.key &&
            child.libraryID === this.libraryID
          ) {
            ids.push(child.id);
          }
        }
        return ids;
      },
      getNotes() {
        const ids: number[] = [];
        for (const child of items.values()) {
          if (
            !child.deleted &&
            child.itemType === "note" &&
            child.parentKey === this.key &&
            child.libraryID === this.libraryID
          ) {
            ids.push(child.id);
          }
        }
        return ids;
      },
      async getFilePathAsync() {
        if (!this.attachmentFilename) return false;
        const p = fs.join(dataDir, "storage", this.key, this.attachmentFilename);
        return (await fs.exists(p)) ? p : false;
      },
      async saveTx() {
        items.set(this.id, this);
        this.dbTags = new Set(this.tags);
        this.dbSyncState = this._attachmentSyncState ?? 0;
        if (this.dbSyncState === 0 || this.dbSyncState === 3) {
          this.syncUploadMarked = true;
        }
        return this.id;
      },
      async updateSynced(synced: boolean) {
        this.updateSyncedCalledWith.push(synced);
      },
    };
    this.items.set(id, item);
    return item;
  }

  public installGlobals(): void {
    MockZoteroEnv.bindGlobals(this);
  }

  private static bindGlobals(env: MockZoteroEnv): void {
    const g = globalThis as unknown as Record<string, unknown>;

    g.IOUtils = {
      readUTF8: (p: string) => env.fs.readUTF8(p),
      writeUTF8: (p: string, d: string) => env.fs.writeUTF8(p, d),
      read: (p: string) => env.fs.read(p),
      write: (p: string, d: Uint8Array) => env.fs.write(p, d),
      exists: (p: string) => env.fs.exists(p),
      getChildren: (p: string) => env.fs.getChildren(p),
      makeDirectory: (p: string) => env.fs.makeDirectory(p),
      remove: (p: string, opts?: { ignoreAbsent?: boolean; recursive?: boolean }) =>
        env.fs.remove(p, opts),
    };

    g.PathUtils = {
      get profileDir() {
        return env.profileDir;
      },
      join: (...parts: string[]) => env.fs.join(...parts),
    };

    class MockItemCtor {
      constructor(itemType: string) {
        return env.createItem({ itemType });
      }
    }

    class MockSearchCtor {
      private readonly libraryID?: number;
      private readonly conditions: Array<{ field: string; op: string; value: string }> = [];
      constructor(opts?: { libraryID?: number }) {
        this.libraryID = opts?.libraryID;
      }
      addCondition(field: string, op: string, value: string) {
        this.conditions.push({ field, op, value });
      }
      async search(): Promise<number[]> {
        const matched: number[] = [];
        for (const item of env.items.values()) {
          if (this.libraryID !== undefined && item.libraryID !== this.libraryID) continue;
          let ok = true;
          for (const c of this.conditions) {
            if (c.field === "deleted" && c.value === "false" && item.deleted) ok = false;
            if (c.field === "tag" && c.op === "is" && !item.hasTag(c.value)) ok = false;
          }
          if (ok) matched.push(item.id);
        }
        return matched;
      }
    }

    g.Zotero = {
      Libraries: {
        userLibraryID: 1,
        getAll: () => [{ libraryID: 1, name: "My Library" }, { libraryID: 2, name: "Lab Group" }],
        get: (id: number) => (id === 2 ? { libraryID: 2, name: "Lab Group" } : { libraryID: 1, name: "My Library" }),
      },
      DataDirectory: {
        dir: env.dataDir,
      },
      getTempDirectory: () => ({ path: "/tmp" }),
      Item: MockItemCtor,
      Search: MockSearchCtor,
      Items: {
        get: (id: number) => env.items.get(id) ?? false,
        getAsync: async (id: number) => env.items.get(id) ?? false,
        getByLibraryAndKeyAsync: async (libraryID: number, key: string) => {
          for (const item of env.items.values()) {
            if (!item.deleted && item.libraryID === libraryID && item.key === key) {
              return item;
            }
          }
          return false;
        },
        erase: async (ids: number | number[]) => {
          const list = Array.isArray(ids) ? ids : [ids];
          for (const id of list) {
            const item = env.items.get(id);
            if (item) {
              item.deleted = true;
              env.items.delete(id);
            }
          }
        },
      },
      Attachments: {
        LINK_MODE_IMPORTED_FILE: 0,
        getStorageDirectory: (item: MockZoteroItem) => ({
          path: env.fs.join(env.dataDir, "storage", item.key),
        }),
        importFromFile: async (opts: {
          file: string;
          parentItemID?: number;
          libraryID?: number;
          title?: string;
          contentType?: string;
          fileBaseName?: string;
        }) => {
          const parent = opts.parentItemID ? env.items.get(opts.parentItemID) : null;
          const baseName = opts.file.split("/").pop() ?? opts.fileBaseName ?? "file.bin";
          const bytes = await env.fs.read(opts.file);
          const att = env.createItem({
            itemType: "attachment",
            libraryID: opts.libraryID ?? parent?.libraryID ?? 1,
            parentKey: parent?.key ?? null,
            title: opts.title ?? baseName,
            attachmentLinkMode: 0,
            attachmentContentType: opts.contentType ?? "application/octet-stream",
            attachmentFilename: baseName,
          });
          const destPath = env.fs.join(env.dataDir, "storage", att.key, baseName);
          await env.fs.write(destPath, bytes);
          return att;
        },
      },
      Sync: {
        Runner: {
          downloadFile: async (item: MockZoteroItem) => {
            if (!item || typeof item !== "object" || typeof item.id !== "number") {
              throw new TypeError("Zotero.Sync.Runner.downloadFile requires a Zotero.Item");
            }
            env.downloadCalls.push(item.id);
            if (!env.allowRemoteDownload) {
              throw new Error("Offline: cannot download remote file");
            }
            if (!item.attachmentFilename) return false;
            const remoteBytes = env.remoteStorage.get(item.key);
            if (!remoteBytes) return false;
            const destPath = env.fs.join(
              env.dataDir,
              "storage",
              item.key,
              item.attachmentFilename,
            );
            await env.fs.write(destPath, remoteBytes);
            item._attachmentSyncState = 2;
            item.dbSyncState = 2;
            return true;
          },
        },
        Storage: {
          Local: {
            SYNC_STATE_TO_UPLOAD: 0,
            SYNC_STATE_TO_DOWNLOAD: 1,
            SYNC_STATE_IN_SYNC: 2,
            SYNC_STATE_FORCE_UPLOAD: 3,
            SYNC_STATE_FORCE_DOWNLOAD: 4,
            checkForUpdatedFiles: async (_libraryID: number, itemIDs?: number[]) => {
              env.checkForUpdatedFilesCalls += 1;
              let changed = false;
              const ids = itemIDs ?? Array.from(env.items.keys());
              for (const id of ids) {
                const item = env.items.get(id);
                if (!item || !item.isAttachment() || !item.attachmentFilename) continue;
                // Mirrors real Zotero storageLocal.js:349 + dataObjects.js:_objectCache behavior!
                if (item.attachmentSyncState === 0) {
                  continue;
                }
                const p = env.fs.join(env.dataDir, "storage", item.key, item.attachmentFilename);
                if (!(await env.fs.exists(p))) continue;
                const diskBytes = await env.fs.read(p);
                const remoteBytes = env.remoteStorage.get(item.key);
                const diff =
                  !remoteBytes ||
                  diskBytes.byteLength !== remoteBytes.byteLength ||
                  diskBytes.some((b, idx) => b !== remoteBytes[idx]);
                if (diff) {
                  item._attachmentSyncState = 0;
                  item.dbSyncState = 0;
                  item.syncUploadMarked = true;
                  changed = true;
                }
              }
              return changed;
            },
            // Enforces Zotero's REAL 2-argument signature `updateSyncStates(items, syncState)` (storageLocal.js:521)!
            updateSyncStates: async (items: MockZoteroItem[], syncState: number | string) => {
              if (!Array.isArray(items)) {
                throw new TypeError("updateSyncStates expects an array of Zotero.Item objects");
              }
              env.updateSyncStatesCalls += 1;
              const stateMap: Record<string, number> = {
                to_upload: 0,
                to_download: 1,
                in_sync: 2,
                force_upload: 3,
                force_download: 4,
              };
              const numState =
                typeof syncState === "string" ? stateMap[syncState.toLowerCase()] : syncState;
              if (typeof numState !== "number") {
                throw new TypeError(`Invalid syncState: ${String(syncState)}`);
              }
              for (const item of items) {
                if (!item || typeof item.id !== "number") {
                  throw new TypeError("updateSyncStates item missing numeric .id");
                }
                item._attachmentSyncState = numState;
                item.dbSyncState = numState;
                if (numState === 0 || numState === 3) {
                  item.syncUploadMarked = true;
                }
              }
            },
          },
        },
      },
    };
  }

  /** Simulates Zotero's real `getFilesToUpload` (SQLite `syncState IN (0, 3)`) pushing dirty files to cloud & marking them `SYNC_STATE_IN_SYNC (2)`. */
  public async simulateZoteroUploadSync(): Promise<string[]> {
    const uploadedKeys: string[] = [];
    for (const item of this.items.values()) {
      if (
        !item.deleted &&
        item.isAttachment() &&
        item.attachmentFilename &&
        (item.dbSyncState === 0 || item.dbSyncState === 3)
      ) {
        const p = this.fs.join(this.dataDir, "storage", item.key, item.attachmentFilename);
        if (await this.fs.exists(p)) {
          this.remoteStorage.set(item.key, await this.fs.read(p));
          item._attachmentSyncState = 2;
          item.dbSyncState = 2;
          uploadedKeys.push(item.key);
        }
      }
    }
    return uploadedKeys;
  }

  /** Simulates pushing all local storage attachment files to remote Zotero/WebDAV cloud, then wiping local storage on a fresh Device B. */
  public async simulateDeviceSyncToFreshDeviceB(): Promise<void> {
    this.remoteStorage.clear();
    for (const item of this.items.values()) {
      if (item.isAttachment() && item.attachmentFilename) {
        const p = this.fs.join(this.dataDir, "storage", item.key, item.attachmentFilename);
        if (await this.fs.exists(p)) {
          this.remoteStorage.set(item.key, await this.fs.read(p));
          await this.fs.remove(p, { ignoreAbsent: true });
        }
      }
    }
    this.profileDir = "/profile-device-b";
  }
}

describe("Multi-device chat history sync & attachment lifecycle (ChatStoreManager + ChatSearchIndexManager)", () => {
  let env: MockZoteroEnv;
  const origZotero = (globalThis as Record<string, unknown>).Zotero;
  const origIoUtils = (globalThis as Record<string, unknown>).IOUtils;
  const origPathUtils = (globalThis as Record<string, unknown>).PathUtils;

  beforeEach(() => {
    env = new MockZoteroEnv();
    env.installGlobals();
  });

  afterEach(async () => {
    await chatStoreManager.flushAll();
    const g = globalThis as Record<string, unknown>;
    if (origZotero === undefined) delete g.Zotero;
    else g.Zotero = origZotero;
    if (origIoUtils === undefined) delete g.IOUtils;
    else g.IOUtils = origIoUtils;
    if (origPathUtils === undefined) delete g.PathUtils;
    else g.PathUtils = origPathUtils;
  });

  it("syncs chats, images, and external PDFs with exact basenames, marks attachments dirty for upload, and downloads on demand on a second device", async () => {
    const paper = env.createItem({ itemType: "journalArticle", key: "PAPER1", title: "Cosmo Paper" });
    let sess = createEmptySession("paper", "Figure Analysis", 1_000, "sess-1");
    sess = appendNode(sess, {
      id: "u1",
      parentId: null,
      role: "user",
      parts: [
        { type: "markdown", text: "Explain this figure and appendix." },
        { type: "media_ref", assetId: "img001", mimeType: "image/png", caption: "fig1.png" },
        {
          type: "file_ref",
          assetId: "pdf001",
          name: "appendix.pdf",
          mimeType: "application/pdf",
          kind: "pdf",
        },
      ],
      now: 1_001,
    }).session;

    const store: PaperChatStore = {
      schemaVersion: 1,
      paperItemKey: paper.key,
      updatedAt: 1_001,
      activeSessionId: "sess-1",
      sessions: { "sess-1": sess },
    };

    const pngBase64 = btoa("PNG_FAKE_BYTES");
    const pdfBase64 = btoa("%PDF-1.4 FAKE_APPENDIX");

    chatStoreManager.scheduleSave(
      store,
      "attachment",
      [
        { assetId: "img001", mimeType: "image/png", dataBase64: pngBase64, caption: "fig1.png" },
        { assetId: "pdf001", mimeType: "application/pdf", dataBase64: pdfBase64, caption: "appendix.pdf" },
      ],
      true,
      undefined,
      1,
    );
    await chatStoreManager.flushAll();

    // Verify exact basenames, tags, and Zotero File Sync dirty upload flags
    const childAtts = paper.getAttachments().map((id) => env.items.get(id)!);
    const jsonAtt = childAtts.find((a) => a.hasTag(PRISM_CHAT_STORE_TAG));
    const imgAtt = childAtts.find((a) => a.attachmentFilename === `${PRISM_CHAT_MEDIA_PREFIX}img001.png`);
    const pdfAtt = childAtts.find((a) => a.attachmentFilename === `${PRISM_CHAT_MEDIA_PREFIX}pdf001.pdf`);

    expect(jsonAtt).toBeDefined();
    expect(jsonAtt!.attachmentFilename).toBe(PRISM_CHAT_FILENAME);
    expect(jsonAtt!.dbTags.has(PRISM_CHAT_STORE_TAG)).toBe(true);
    expect(jsonAtt!.dbSyncState).toBe(0);
    expect(jsonAtt!.syncUploadMarked).toBe(true);
    expect(jsonAtt!.updateSyncedCalledWith).toContain(false);
    expect(imgAtt?.dbTags.has(PRISM_CHAT_MEDIA_TAG)).toBe(true);
    expect(pdfAtt?.dbTags.has(PRISM_CHAT_MEDIA_TAG)).toBe(true);
    expect(env.updateSyncStatesCalls).toBeGreaterThan(0);

    // Simulate Device B in Zotero "Download files as needed" mode (no local files until downloadFile runs!)
    await env.simulateDeviceSyncToFreshDeviceB();
    env.downloadCalls = [];

    const loadedOnB = await chatStoreManager.loadStore(paper.key, "paper", "attachment", 1);
    expect(loadedOnB.mergedConflict).toBe(false);
    expect(Object.keys(loadedOnB.store.sessions)).toEqual(["sess-1"]);
    expect(loadedOnB.mediaDataUrls["img001"]).toBe(`data:image/png;base64,${pngBase64}`);
    expect(loadedOnB.mediaDataUrls["pdf001"]).toBe(`data:application/pdf;base64,${pdfBase64}`);
    // All 3 attachments triggered on-demand downloads
    expect(env.downloadCalls).toContain(jsonAtt!.id);
    expect(env.downloadCalls).toContain(imgAtt!.id);
    expect(env.downloadCalls).toContain(pdfAtt!.id);
  });

  it("cleanly accepts remote renames and deletions on a synced device without false conflict or resurrecting deleted sessions/media", async () => {
    const paper = env.createItem({ itemType: "journalArticle", key: "PAPER2", title: "Sync Paper" });
    const s1 = appendNode(createEmptySession("paper", "Keep Me", 1_000, "s1"), {
      id: "u1",
      parentId: null,
      role: "user",
      parts: [
        { type: "markdown", text: "Keep" },
        { type: "media_ref", assetId: "keepImg", mimeType: "image/png" },
      ],
      now: 1_001,
    }).session;
    const s2 = appendNode(createEmptySession("paper", "Delete Me", 1_000, "s2"), {
      id: "u2",
      parentId: null,
      role: "user",
      parts: [
        { type: "markdown", text: "Delete" },
        { type: "media_ref", assetId: "delImg", mimeType: "image/png" },
      ],
      now: 1_002,
    }).session;

    const initialStore: PaperChatStore = {
      schemaVersion: 1,
      paperItemKey: paper.key,
      updatedAt: 1_002,
      activeSessionId: "s1",
      sessions: { s1, s2 },
    };

    // Device A saves initial store with 2 sessions & 2 images (creates local profile cache + local media cache on Device A)
    chatStoreManager.scheduleSave(
      initialStore,
      "attachment",
      [
        { assetId: "keepImg", mimeType: "image/png", dataBase64: btoa("KEEP") },
        { assetId: "delImg", mimeType: "image/png", dataBase64: btoa("DEL") },
      ],
      true,
      undefined,
      1,
    );
    await chatStoreManager.flushAll();
    expect(await env.fs.exists("/profile-device-a/prism-cache/media/delImg.png")).toBe(true);
    expect(await env.fs.exists("/profile-device-a/prism-cache/media/keepImg.png")).toBe(true);

    // Device B loads it, renames s1, and deletes s2 remotely
    env.profileDir = "/profile-device-b";
    const initialLoadB = await chatStoreManager.loadStore(paper.key, "paper", "attachment", 1);
    expect(Object.keys(initialLoadB.store.sessions).sort()).toEqual(["s1", "s2"]);
    const renamed = renameSessionInStore(initialLoadB.store, "s1", "Renamed on Device B", 2_000);
    const { store: afterDel } = deleteSessionsFromStore(renamed, {
      sessionId: "s2",
      defaultScope: "paper",
      now: 2_500,
    });
    await chatStoreManager.deleteSessionAndSync(afterDel, "attachment", undefined, 1, {
      deletedSessionId: "s2",
    });

    // Switch back to Device A (still has old local cache with s1 + s2 + delImg.png!)
    env.profileDir = "/profile-device-a";
    const reloadedA = await chatStoreManager.loadStore(paper.key, "paper", "attachment", 1);
    expect(reloadedA.mergedConflict).toBe(false);
    expect(Object.keys(reloadedA.store.sessions)).toEqual(["s1"]);
    expect(reloadedA.store.sessions["s1"]?.title).toBe("Renamed on Device B");
    expect(reloadedA.mediaDataUrls["keepImg"]).toBeDefined();
    expect(reloadedA.mediaDataUrls["delImg"]).toBeUndefined();
    // Stale local cached image for deleted session s2 MUST be removed from Device A's cache!
    expect(await env.fs.exists("/profile-device-a/prism-cache/media/delImg.png")).toBe(false);
    expect(await env.fs.exists("/profile-device-a/prism-cache/media/keepImg.png")).toBe(true);
  });

  it("purges local cache, media, and search index on remote full delete, while preserving local cache when offline", async () => {
    const paper = env.createItem({ itemType: "journalArticle", key: "PAPER3", title: "Purge Test" });
    const s1 = appendNode(createEmptySession("paper", "Ephemeral Chat", 1_000, "s1"), {
      id: "u1",
      parentId: null,
      role: "user",
      parts: [
        { type: "markdown", text: "Temporary discussion" },
        { type: "media_ref", assetId: "imgP3", mimeType: "image/png" },
        {
          type: "file_ref",
          assetId: "pdfP3",
          name: "temp.pdf",
          mimeType: "application/pdf",
          kind: "pdf",
        },
      ],
      now: 1_001,
    }).session;

    const store: PaperChatStore = {
      schemaVersion: 1,
      paperItemKey: paper.key,
      updatedAt: 1_001,
      activeSessionId: "s1",
      sessions: { s1 },
    };

    // Device A saves chat + PNG + PDF (populates Device A local cache + local media cache, wasSynced = true)
    chatStoreManager.scheduleSave(
      store,
      "attachment",
      [
        { assetId: "imgP3", mimeType: "image/png", dataBase64: btoa("IMG3") },
        { assetId: "pdfP3", mimeType: "application/pdf", dataBase64: btoa("PDF3") },
      ],
      true,
      undefined,
      1,
    );
    await chatStoreManager.flushAll();
    expect(await env.fs.exists("/profile-device-a/prism-cache/stores/PAPER3.json")).toBe(true);
    expect(await env.fs.exists("/profile-device-a/prism-cache/media/imgP3.png")).toBe(true);
    expect(await env.fs.exists("/profile-device-a/prism-cache/media/pdfP3.pdf")).toBe(true);

    // Case 1: Offline mode on Device A — Zotero item still exists, but its storage file isn't downloaded and download fails
    const jsonAtt = paper
      .getAttachments()
      .map((id) => env.items.get(id)!)
      .find((a) => a.hasTag(PRISM_CHAT_STORE_TAG))!;
    const jsonDiskPath = env.fs.join(env.dataDir, "storage", jsonAtt.key, PRISM_CHAT_FILENAME);
    const savedJsonBytes = await env.fs.read(jsonDiskPath);
    await env.fs.remove(jsonDiskPath, { ignoreAbsent: true });
    env.allowRemoteDownload = false;

    const offlineLoad = await chatStoreManager.loadStore(paper.key, "paper", "attachment", 1);
    expect(Object.keys(offlineLoad.store.sessions)).toEqual(["s1"]);
    expect(await env.fs.exists("/profile-device-a/prism-cache/stores/PAPER3.json")).toBe(true);

    // Restore file and re-enable downloads
    await env.fs.write(jsonDiskPath, savedJsonBytes);
    env.allowRemoteDownload = true;

    // Case 2: Device B permanently deletes the entire chat history remotely
    env.profileDir = "/profile-device-b";
    const { store: cleared } = deleteSessionsFromStore(store, {
      deleteAll: true,
      defaultScope: "paper",
      now: 3_000,
    });
    const delRes = await chatStoreManager.deleteSessionAndSync(cleared, "attachment", undefined, 1, {
      deleteAll: true,
    });
    expect(delRes.purgedItem).toBe(true);
    expect(paper.getAttachments()).toHaveLength(0);

    // Device A runs global search index rebuild -> detects wasSynced store is gone remotely and purges stale cache & media!
    env.profileDir = "/profile-device-a";
    const stats = await chatSearchIndexManager.rebuildIndex();
    expect(stats.storeCount).toBe(0);
    expect(stats.sessionCount).toBe(0);
    expect(await env.fs.exists("/profile-device-a/prism-cache/stores/PAPER3.json")).toBe(false);
    expect(await env.fs.exists("/profile-device-a/prism-cache/media/imgP3.png")).toBe(false);
    expect(await env.fs.exists("/profile-device-a/prism-cache/media/pdfP3.pdf")).toBe(false);
  });

  it("merges concurrent remote edits via pre-write guard and consolidates duplicate offline attachments & duplicate workspace items", async () => {
    // Two devices offline BOTH created a `[Prism AI Research Workspace]` item with separate chats & images
    const ws1 = env.createItem({
      itemType: "document",
      key: "WS_A",
      title: "[Prism AI Research Workspace]",
      dateAdded: "2026-01-01 00:00:01",
      tags: [PRISM_WORKSPACE_TAG],
    });
    const ws2 = env.createItem({
      itemType: "document",
      key: "WS_B",
      title: "[Prism AI Research Workspace]",
      dateAdded: "2026-01-01 00:00:02",
      tags: [PRISM_WORKSPACE_TAG],
    });

    const sessA = appendNode(createEmptySession("library", "Workspace A", 1_000, "ws-a"), {
      id: "ua",
      parentId: null,
      role: "user",
      parts: [
        { type: "markdown", text: "Chat from Device A" },
        { type: "media_ref", assetId: "imgWsA", mimeType: "image/png" },
      ],
      now: 1_001,
    }).session;
    const sessB = appendNode(createEmptySession("library", "Workspace B", 2_000, "ws-b"), {
      id: "ub",
      parentId: null,
      role: "user",
      parts: [
        { type: "markdown", text: "Chat from Device B" },
        { type: "media_ref", assetId: "imgWsB", mimeType: "image/png" },
      ],
      now: 2_001,
    }).session;

    const storeA: PaperChatStore = {
      schemaVersion: 1,
      paperItemKey: WORKSPACE_STORE_KEY,
      updatedAt: 1_001,
      activeSessionId: "ws-a",
      sessions: { "ws-a": sessA },
    };
    const storeB: PaperChatStore = {
      schemaVersion: 1,
      paperItemKey: WORKSPACE_STORE_KEY,
      updatedAt: 2_001,
      activeSessionId: "ws-b",
      sessions: { "ws-b": sessB },
    };

    const writeChildFile = async (
      parent: MockZoteroItem,
      filename: string,
      tag: string,
      content: Uint8Array,
    ) => {
      const att = env.createItem({
        itemType: "attachment",
        parentKey: parent.key,
        libraryID: parent.libraryID,
        attachmentLinkMode: 0,
        attachmentFilename: filename,
        tags: [tag],
      });
      await env.fs.write(env.fs.join(env.dataDir, "storage", att.key, filename), content);
      return att;
    };

    await writeChildFile(
      ws1,
      PRISM_CHAT_FILENAME,
      PRISM_CHAT_STORE_TAG,
      new TextEncoder().encode(JSON.stringify(storeA)),
    );
    await writeChildFile(ws1, `${PRISM_CHAT_MEDIA_PREFIX}imgWsA.png`, PRISM_CHAT_MEDIA_TAG, new TextEncoder().encode("A_IMG"));
    await writeChildFile(
      ws2,
      PRISM_CHAT_FILENAME,
      PRISM_CHAT_STORE_TAG,
      new TextEncoder().encode(JSON.stringify(storeB)),
    );
    await writeChildFile(ws2, `${PRISM_CHAT_MEDIA_PREFIX}imgWsB.png`, PRISM_CHAT_MEDIA_TAG, new TextEncoder().encode("B_IMG"));

    // Saving a new session from Device A MUST merge ws-b via pre-write guard, migrate imgWsB to WS_A, and erase WS_B!
    const sessC = appendNode(createEmptySession("library", "Workspace C", 3_000, "ws-c"), {
      id: "uc",
      parentId: null,
      role: "user",
      text: "New chat on Device A",
      now: 3_001,
    }).session;
    const staleLocalStore: PaperChatStore = {
      schemaVersion: 1,
      paperItemKey: WORKSPACE_STORE_KEY,
      updatedAt: 3_001,
      activeSessionId: "ws-c",
      sessions: { "ws-a": sessA, "ws-c": sessC },
    };

    chatStoreManager.scheduleSave(staleLocalStore, "attachment", [], true, undefined, 1);
    await chatStoreManager.flushAll();

    // Duplicate workspace WS_B must be erased; WS_A must now contain ALL 3 sessions & BOTH images!
    expect(env.items.has(ws2.id)).toBe(false);
    expect(env.items.has(ws1.id)).toBe(true);
    const loaded = await chatStoreManager.loadStore(WORKSPACE_STORE_KEY, "library", "attachment", 1);
    expect(Object.keys(loaded.store.sessions).sort()).toEqual(["ws-a", "ws-b", "ws-c"]);
    expect(loaded.mediaDataUrls["imgWsA"]).toBe(`data:image/png;base64,${btoa("A_IMG")}`);
    expect(loaded.mediaDataUrls["imgWsB"]).toBe(`data:image/png;base64,${btoa("B_IMG")}`);

    // Deleting all workspace sessions erases the workspace item itself as well as all attachments!
    const { store: clearedWs } = deleteSessionsFromStore(loaded.store, {
      deleteAll: true,
      defaultScope: "library",
      now: 4_000,
    });
    const purgeWs = await chatStoreManager.deleteSessionAndSync(clearedWs, "attachment", undefined, 1, {
      deleteAll: true,
    });
    expect(purgeWs.purgedItem).toBe(true);
    expect(env.items.has(ws1.id)).toBe(false);
  });

  it("removes only orphaned Zotero media attachments and local cache files on single-session delete, and removes everything on full delete", async () => {
    const paper = env.createItem({ itemType: "journalArticle", key: "PAPER4", title: "Media Cleanup" });
    const s1 = appendNode(createEmptySession("paper", "Session 1", 1_000, "s1"), {
      id: "u1",
      parentId: null,
      role: "user",
      parts: [
        { type: "markdown", text: "One" },
        { type: "media_ref", assetId: "imgOnly1", mimeType: "image/png" },
        { type: "file_ref", assetId: "pdfOnly1", name: "a.pdf", mimeType: "application/pdf", kind: "pdf" },
        { type: "media_ref", assetId: "imgShared", mimeType: "image/png" },
      ],
      now: 1_001,
    }).session;
    const s2 = appendNode(createEmptySession("paper", "Session 2", 1_000, "s2"), {
      id: "u2",
      parentId: null,
      role: "user",
      parts: [
        { type: "markdown", text: "Two" },
        { type: "media_ref", assetId: "imgOnly2", mimeType: "image/png" },
        { type: "media_ref", assetId: "imgShared", mimeType: "image/png" },
      ],
      now: 1_002,
    }).session;

    const store: PaperChatStore = {
      schemaVersion: 1,
      paperItemKey: paper.key,
      updatedAt: 1_002,
      activeSessionId: "s1",
      sessions: { s1, s2 },
    };

    chatStoreManager.scheduleSave(
      store,
      "attachment",
      [
        { assetId: "imgOnly1", mimeType: "image/png", dataBase64: btoa("1") },
        { assetId: "pdfOnly1", mimeType: "application/pdf", dataBase64: btoa("P1") },
        { assetId: "imgOnly2", mimeType: "image/png", dataBase64: btoa("2") },
        { assetId: "imgShared", mimeType: "image/png", dataBase64: btoa("S") },
      ],
      true,
      undefined,
      1,
    );
    await chatStoreManager.flushAll();
    expect(paper.getAttachments()).toHaveLength(5); // 1 JSON + 4 media

    // Delete Session 1 -> imgOnly1 & pdfOnly1 erased from Zotero AND local cache; imgOnly2 & imgShared survive!
    const { store: afterDel1 } = deleteSessionsFromStore(store, {
      sessionId: "s1",
      defaultScope: "paper",
      now: 2_000,
    });
    const res1 = await chatStoreManager.deleteSessionAndSync(afterDel1, "attachment", undefined, 1, {
      deletedSessionId: "s1",
    });
    expect(res1.purgedItem).toBe(false);
    const remainingMediaNames = paper
      .getAttachments()
      .map((id) => env.items.get(id)!.attachmentFilename)
      .sort();
    expect(remainingMediaNames).toEqual([
      PRISM_CHAT_FILENAME,
      `${PRISM_CHAT_MEDIA_PREFIX}imgOnly2.png`,
      `${PRISM_CHAT_MEDIA_PREFIX}imgShared.png`,
    ]);
    expect(await env.fs.exists("/profile-device-a/prism-cache/media/imgOnly1.png")).toBe(false);
    expect(await env.fs.exists("/profile-device-a/prism-cache/media/pdfOnly1.pdf")).toBe(false);
    expect(await env.fs.exists("/profile-device-a/prism-cache/media/imgOnly2.png")).toBe(true);
    expect(await env.fs.exists("/profile-device-a/prism-cache/media/imgShared.png")).toBe(true);

    // Delete Session 2 (last session) -> ALL Zotero attachments & ALL local cache/media files removed!
    const { store: afterDel2 } = deleteSessionsFromStore(res1.finalStore, {
      sessionId: "s2",
      defaultScope: "paper",
      now: 3_000,
    });
    const res2 = await chatStoreManager.deleteSessionAndSync(afterDel2, "attachment", undefined, 1, {
      deletedSessionId: "s2",
    });
    expect(res2.purgedItem).toBe(true);
    expect(paper.getAttachments()).toHaveLength(0);
    expect(await env.fs.exists("/profile-device-a/prism-cache/stores/PAPER4.json")).toBe(false);
    expect(await env.fs.exists("/profile-device-a/prism-cache/media/imgOnly2.png")).toBe(false);
    expect(await env.fs.exists("/profile-device-a/prism-cache/media/imgShared.png")).toBe(false);
  });

  it("cleans obsolete store items cleanly when switching between attachment mode and note mode while keeping media synced", async () => {
    const paper = env.createItem({ itemType: "journalArticle", key: "PAPER5", title: "Mode Switch" });
    const s1 = appendNode(createEmptySession("paper", "Mode Test", 1_000, "s1"), {
      id: "u1",
      parentId: null,
      role: "user",
      parts: [
        { type: "markdown", text: "Hello across modes" },
        { type: "media_ref", assetId: "imgMode", mimeType: "image/png" },
      ],
      now: 1_001,
    }).session;
    const store: PaperChatStore = {
      schemaVersion: 1,
      paperItemKey: paper.key,
      updatedAt: 1_001,
      activeSessionId: "s1",
      sessions: { s1 },
    };

    // Start in attachment mode
    chatStoreManager.scheduleSave(
      store,
      "attachment",
      [{ assetId: "imgMode", mimeType: "image/png", dataBase64: btoa("MODE_IMG") }],
      true,
      undefined,
      1,
    );
    await chatStoreManager.flushAll();
    expect(paper.getAttachments()).toHaveLength(2); // JSON + media
    expect(paper.getNotes()).toHaveLength(0);

    // Switch to note mode -> JSON attachment removed, note created, media attachment preserved!
    chatStoreManager.scheduleSave({ ...store, updatedAt: 2_000 }, "note", [], true, undefined, 1);
    await chatStoreManager.flushAll();
    expect(paper.getNotes()).toHaveLength(1);
    expect(paper.getAttachments().map((id) => env.items.get(id)!.attachmentFilename)).toEqual([
      `${PRISM_CHAT_MEDIA_PREFIX}imgMode.png`,
    ]);

    const loadedInNoteMode = await chatStoreManager.loadStore(paper.key, "paper", "note", 1);
    expect(Object.keys(loadedInNoteMode.store.sessions)).toEqual(["s1"]);
    expect(loadedInNoteMode.mediaDataUrls["imgMode"]).toBe(
      `data:image/png;base64,${btoa("MODE_IMG")}`,
    );

    // Switch back to attachment mode -> note removed, JSON recreated, media preserved!
    chatStoreManager.scheduleSave({ ...store, updatedAt: 3_000 }, "attachment", [], true, undefined, 1);
    await chatStoreManager.flushAll();
    expect(paper.getNotes()).toHaveLength(0);
    expect(paper.getAttachments().map((id) => env.items.get(id)!.attachmentFilename).sort()).toEqual([
      PRISM_CHAT_FILENAME,
      `${PRISM_CHAT_MEDIA_PREFIX}imgMode.png`,
    ]);
  });

  it("uploads in-place updated chat JSON after prior sync (Windows -> Mac regression) and replaces stale local file when marked to_download / force_download", async () => {
    const paper = env.createItem({
      itemType: "journalArticle",
      key: "R6H8NIMU",
      title: "VLASH: Real-Time VLAs",
    });

    // 1. Initial turn synced to cloud (Device A uploads v1, Zotero marks dbSyncState = 2 IN_SYNC)
    let sess = createEmptySession("paper", "Run /summarize", 1_000, "sess-vlash");
    sess = appendNode(sess, {
      id: "u1",
      parentId: null,
      role: "user",
      text: "Run /summarize",
      now: 1_001,
    }).session;
    sess = appendNode(sess, {
      id: "a1",
      parentId: "u1",
      role: "assistant",
      text: "",
      model: "claude-opus-5-5",
      now: 1_002,
    }).session;

    const v1Store: PaperChatStore = {
      schemaVersion: 1,
      paperItemKey: paper.key,
      updatedAt: 1_002,
      activeSessionId: "sess-vlash",
      sessions: { "sess-vlash": sess },
    };

    chatStoreManager.scheduleSave(v1Store, "attachment", [], true, undefined, 1);
    await chatStoreManager.flushAll();

    const jsonAtt = paper
      .getAttachments()
      .map((id) => env.items.get(id)!)
      .find((a) => a.attachmentFilename === PRISM_CHAT_FILENAME)!;
    expect(jsonAtt).toBeDefined();
    expect(jsonAtt.dbTags.has(PRISM_CHAT_STORE_TAG)).toBe(true);
    expect(jsonAtt.dbSyncState).toBe(0);

    // Zotero auto-sync uploads v1 -> SQLite dbSyncState becomes 2 (SYNC_STATE_IN_SYNC)
    const firstUpload = await env.simulateZoteroUploadSync();
    expect(firstUpload).toEqual([jsonAtt.key]);
    expect(jsonAtt.dbSyncState).toBe(2);
    const v1BytesOnMacDisk = new Uint8Array(env.remoteStorage.get(jsonAtt.key)!);

    // 2. Streaming finishes on Windows: overwrites prism-chat-history.json in place with completed summary!
    const completedSess = {
      ...sess,
      updatedAt: 91_000,
      nodes: {
        ...sess.nodes,
        a1: {
          ...sess.nodes["a1"]!,
          parts: [{ type: "markdown" as const, text: "# VLASH Summary\n\nFull completed analysis." }],
          updatedAt: 91_000,
        },
      },
    };
    const v2Store: PaperChatStore = {
      ...v1Store,
      updatedAt: 91_000,
      sessions: { "sess-vlash": completedSess },
    };

    chatStoreManager.scheduleSave(v2Store, "attachment", [], true, undefined, 1);
    await chatStoreManager.flushAll();

    // Critical regression check: SQLite syncState MUST be 0 (SYNC_STATE_TO_UPLOAD), NOT stuck at 2!
    expect(jsonAtt.dbSyncState).toBe(0);
    expect(jsonAtt.attachmentSyncState).toBe(0);

    // Manual Zotero Sync on Windows uploads v2 cleanly to cloud!
    const secondUpload = await env.simulateZoteroUploadSync();
    expect(secondUpload).toEqual([jsonAtt.key]);
    const cloudJson = JSON.parse(new TextDecoder().decode(env.remoteStorage.get(jsonAtt.key)!));
    expect(cloudJson.updatedAt).toBe(91_000);

    // 3. On MacBook (on-demand mode): old v1 file is STILL sitting on disk, while Data Sync flagged
    //    attachmentSyncState = 4 (SYNC_STATE_FORCE_DOWNLOAD). Loading MUST call Zotero.Sync.Runner.downloadFile
    //    and replace the stale v1 file with v2!
    env.profileDir = "/profile-macbook";
    const macDiskPath = env.fs.join(env.dataDir, "storage", jsonAtt.key, PRISM_CHAT_FILENAME);
    await env.fs.write(macDiskPath, v1BytesOnMacDisk);
    jsonAtt._attachmentSyncState = 4; // SYNC_STATE_FORCE_DOWNLOAD
    jsonAtt.dbSyncState = 4;
    env.downloadCalls = [];

    const loadedMac = await chatStoreManager.loadStore(paper.key, "paper", "attachment", 1);
    expect(env.downloadCalls).toContain(jsonAtt.id);
    expect(loadedMac.store.updatedAt).toBe(91_000);
    expect(loadedMac.store.sessions["sess-vlash"]?.nodes["a1"]?.parts[0]).toEqual({
      type: "markdown",
      text: "# VLASH Summary\n\nFull completed analysis.",
    });

    // 4. Self-heal check: if a previously poisoned attachment has newer bytes on disk while
    //    dbSyncState is stuck at 2 (IN_SYNC), loading it auto-heals dbSyncState back to 0!
    await env.fs.write(macDiskPath, new TextEncoder().encode(JSON.stringify({ ...v2Store, updatedAt: 99_999 })));
    jsonAtt._attachmentSyncState = 2;
    jsonAtt.dbSyncState = 2;
    await chatStoreManager.loadStore(paper.key, "paper", "attachment", 1);
    // Flush microtask for background self-heal
    await Promise.resolve();
    await Promise.resolve();
    expect(jsonAtt.dbSyncState).toBe(0);
  });

  it("keeps mid-stream drafts localOnly so Zotero never syncs empty assistant placeholders, then flushes completed turn + cached user images atomically", async () => {
    const paper = env.createItem({ itemType: "journalArticle", key: "PAPER_STREAM", title: "Stream Paper" });
    let sess = createEmptySession("paper", "Figure Question", 1_000, "s-stream");
    sess = appendNode(sess, {
      id: "u1",
      parentId: null,
      role: "user",
      parts: [
        { type: "markdown", text: "Explain this figure" },
        { type: "media_ref", assetId: "userCrop1", mimeType: "image/png" },
      ],
      now: 1_001,
    }).session;
    sess = appendNode(sess, {
      id: "a1",
      parentId: "u1",
      role: "assistant",
      text: "",
      model: "claude-opus-5-5",
      now: 1_002,
    }).session;

    const draftStore: PaperChatStore = {
      schemaVersion: 1,
      paperItemKey: paper.key,
      updatedAt: 1_002,
      activeSessionId: "s-stream",
      sessions: { "s-stream": sess },
    };

    // Start streaming: localOnly = true -> NO Zotero attachment created yet!
    chatStoreManager.scheduleSave(
      draftStore,
      "attachment",
      [{ assetId: "userCrop1", mimeType: "image/png", dataBase64: btoa("USER_CROP") }],
      false,
      undefined,
      1,
      { localOnly: true },
    );
    await chatStoreManager.flushAll();
    expect(paper.getAttachments()).toHaveLength(0);

    // Tab-switch / background stream completion can still load the draft + image from local cache!
    const midStreamLoad = await chatStoreManager.loadStore(paper.key, "paper", "attachment", 1);
    expect(midStreamLoad.store.sessions["s-stream"]?.nodes["u1"]).toBeDefined();
    expect(midStreamLoad.mediaDataUrls["userCrop1"]).toBe(`data:image/png;base64,${btoa("USER_CROP")}`);

    // Stream completes -> immediate flush creates BOTH completed JSON AND user's image as synced Zotero attachments!
    const doneStore: PaperChatStore = {
      ...draftStore,
      updatedAt: 5_000,
      sessions: {
        "s-stream": {
          ...sess,
          updatedAt: 5_000,
          nodes: {
            ...sess.nodes,
            a1: {
              ...sess.nodes["a1"]!,
              parts: [{ type: "markdown", text: "Completed figure explanation." }],
              updatedAt: 5_000,
            },
          },
        },
      },
    };
    chatStoreManager.scheduleSave(doneStore, "attachment", [], true, undefined, 1);
    await chatStoreManager.flushAll();

    const attNames = paper
      .getAttachments()
      .map((id) => env.items.get(id)!.attachmentFilename)
      .sort();
    expect(attNames).toEqual([PRISM_CHAT_FILENAME, `${PRISM_CHAT_MEDIA_PREFIX}userCrop1.png`]);
  });

  it("stores and syncs ALL user-uploaded files, generated files, media, and chat objects across devices in both Attachment and Note modes", async () => {
    const paper = env.createItem({
      itemType: "journalArticle",
      key: "PAPER_ALL_OBJECTS",
      title: "Multimodal Code Execution Paper",
    });

    const userImgBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4]);
    const userPdfBytes = new TextEncoder().encode("%PDF-1.7\nuser supplementary doc");
    // > 32 KB CSV to prove full original file bytes sync in `_ai_chat_media` beyond the JSON preview cap!
    const largeCsvText = `id,value\n${Array.from({ length: 4000 }, (_, i) => `${i},${i * 2}`).join("\n")}\n`;
    expect(largeCsvText.length).toBeGreaterThan(33_000);
    const largeCsvBytes = new TextEncoder().encode(largeCsvText);
    const userXlsxBytes = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x06, 0x00]);
    const userParquetBytes = new Uint8Array([0x50, 0x41, 0x52, 0x31, 0x00, 0x01, 0x02, 0x03]);
    const genImgBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 9, 8, 7, 6]);
    const genAudioBytes = new Uint8Array([0x49, 0x44, 0x33, 0x03, 0x00, 0x00]);
    const genPyBytes = new TextEncoder().encode("import pandas as pd\nprint('ok')\n");
    const genZipBytes = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x0a, 0x00, 0x99, 0x88]);

    const toB64 = (bytes: Uint8Array): string => {
      let s = "";
      const chunk = 0x8000;
      for (let i = 0; i < bytes.length; i += chunk) {
        s += String.fromCharCode(...bytes.subarray(i, Math.min(i + chunk, bytes.length)));
      }
      return btoa(s);
    };

    let sess = createEmptySession("paper", "Full Objects Sync", 10_000, "sess-all");
    sess = appendNode(sess, {
      id: "u1",
      parentId: null,
      role: "user",
      parts: [
        { type: "markdown", text: "Analyze all uploaded files and generate plots + archives." },
        { type: "media_ref", assetId: "u-img", mimeType: "image/png", caption: "Figure 1.2", byteSize: userImgBytes.byteLength },
        { type: "pdf_crop_ref", attachmentKey: "ATT_MAIN", pageIndex: 3, rect: [12, 24, 300, 400], caption: "Table 2 crop" },
        { type: "file_ref", assetId: "u-pdf", name: "supp.pdf", mimeType: "application/pdf", kind: "pdf", byteSize: userPdfBytes.byteLength, source: "user" },
        {
          type: "file_ref",
          assetId: "u-csv",
          name: "measurements.csv",
          mimeType: "text/csv",
          kind: "text",
          byteSize: largeCsvBytes.byteLength,
          textContent: largeCsvText.slice(0, 32_000),
          source: "user",
        },
        {
          type: "file_ref",
          assetId: "u-xlsx",
          name: "lab_sheet.xlsx",
          mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          kind: "binary",
          byteSize: userXlsxBytes.byteLength,
          source: "user",
        },
        {
          type: "file_ref",
          assetId: "u-pq",
          name: "embeddings.parquet",
          mimeType: "application/vnd.apache.parquet",
          kind: "binary",
          byteSize: userParquetBytes.byteLength,
          source: "user",
        },
      ],
      attachedQuotes: [{ text: "Key ablation claim", pageNumber: 4 }],
      attachedMentions: [{ id: "item:REF1", kind: "item", key: "REF1", label: "Baseline Paper", estimatedTokens: 1200 }],
      attachedCommands: [{ id: "skill:summarize", kind: "skill", trigger: "/summarize", label: "Summarize", skillId: "summarize" }],
      now: 10_001,
    }).session;

    sess = appendNode(sess, {
      id: "a1",
      parentId: "u1",
      role: "assistant",
      parts: [{ type: "markdown", text: "" }],
      model: "gpt-6.2-sol",
      reasoningEffort: "high",
      now: 10_002,
    }).session;

    const draftStore: PaperChatStore = {
      schemaVersion: 1,
      paperItemKey: paper.key,
      updatedAt: 10_002,
      activeSessionId: "sess-all",
      sessions: { "sess-all": sess },
    };

    // 1. Mid-stream localOnly save buffers ALL 5 user uploads without touching Zotero sync DB
    chatStoreManager.scheduleSave(
      draftStore,
      "attachment",
      [
        { assetId: "u-img", mimeType: "image/png", dataBase64: toB64(userImgBytes), caption: "Figure 1.2" },
        { assetId: "u-pdf", mimeType: "application/pdf", dataBase64: toB64(userPdfBytes), caption: "supp.pdf" },
        { assetId: "u-csv", mimeType: "text/csv", dataBase64: toB64(largeCsvBytes), caption: "measurements.csv" },
        {
          assetId: "u-xlsx",
          mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          dataBase64: toB64(userXlsxBytes),
          caption: "lab_sheet.xlsx",
        },
        {
          assetId: "u-pq",
          mimeType: "application/vnd.apache.parquet",
          dataBase64: toB64(userParquetBytes),
          caption: "embeddings.parquet",
        },
      ],
      false,
      undefined,
      1,
      { localOnly: true },
    );
    await chatStoreManager.flushAll();
    expect(paper.getAttachments()).toHaveLength(0);

    // 2. Stream completes with assistant code execution, generated image/audio/py/zip, reasoningTokens, citations, proposals, clarifications, plus an errored sibling branch
    let completedSess: ChatSession = {
      ...sess,
      updatedAt: 20_000,
      nodes: {
        ...sess.nodes,
        a1: {
          ...sess.nodes["a1"]!,
          parts: [
            { type: "markdown" as const, text: "Completed analysis and exported files [1]." },
            { type: "media_ref" as const, assetId: "g-img", mimeType: "image/png", caption: "squares.png", provider: "OpenAI", model: "gpt-6.2-sol", byteSize: genImgBytes.byteLength },
            { type: "media_ref" as const, assetId: "g-aud", mimeType: "audio/mpeg", caption: "Audio overview", byteSize: genAudioBytes.byteLength },
            {
              type: "file_ref" as const,
              assetId: "g-py",
              name: "analysis.py",
              mimeType: "text/x-python",
              kind: "text" as const,
              byteSize: genPyBytes.byteLength,
              textContent: "import pandas as pd\nprint('ok')\n",
              provider: "OpenAI",
              model: "gpt-6.2-sol",
              source: "assistant" as const,
            },
            {
              type: "file_ref" as const,
              assetId: "g-zip",
              name: "bundle.zip",
              mimeType: "application/zip",
              kind: "binary" as const,
              byteSize: genZipBytes.byteLength,
              provider: "OpenAI",
              model: "gpt-6.2-sol",
              source: "assistant" as const,
            },
          ],
          reasoning: "Verified all columns and ran regression.",
          reasoningDurationMs: 4_320,
          usage: { inputTokens: 2_500, outputTokens: 800, reasoningTokens: 1_100, estimatedCostUsd: 0.042 },
          toolActivities: [
            {
              id: "ci-run-1",
              name: "Code Interpreter",
              status: "done" as const,
              codeExecution: {
                language: "python",
                code: "print('mean=42.5')",
                stdout: "mean=42.5\n",
                exitCode: 0,
              },
            },
          ],
          citations: [
            {
              id: "cit-1",
              itemKey: paper.key,
              pageNumber: 4,
              pageIndex: 3,
              quoteSnippet: "Key ablation claim",
            },
          ],
          proposals: [
            {
              id: "prop-all-1",
              kind: "manage_tags" as const,
              title: "Add tags",
              summary: "Add #verified",
              status: "committed" as const,
              items: [],
              createdAt: 19_000,
              updatedAt: 19_500,
            },
          ],
          clarifications: [
            {
              id: "clar-all-1",
              requestId: "r-clar",
              title: "Output format",
              questions: [],
              status: "answered" as const,
              answers: [{ questionId: "q1", selectedLabels: ["CSV + ZIP"] }],
              createdAt: 18_000,
              updatedAt: 18_500,
            },
          ],
          updatedAt: 20_000,
        },
      },
    };
    completedSess = appendNode(completedSess, {
      id: "a2-err",
      parentId: "u1",
      role: "assistant",
      text: "Partial",
      error: "Context window exceeded",
      now: 20_500,
    }).session;
    completedSess.nodes["a2-err"]!.errorCode = "context_length";
    completedSess.nodes["a2-err"]!.errorAction = "compact";

    const doneStore: PaperChatStore = {
      ...draftStore,
      updatedAt: 20_500,
      sessions: { "sess-all": completedSess },
    };

    // Only pass the NEW assistant pending blobs; buffered user blobs MUST also upload automatically!
    chatStoreManager.scheduleSave(
      doneStore,
      "attachment",
      [
        { assetId: "g-img", mimeType: "image/png", dataBase64: toB64(genImgBytes), caption: "squares.png", provider: "OpenAI", model: "gpt-6.2-sol" },
        { assetId: "g-aud", mimeType: "audio/mpeg", dataBase64: toB64(genAudioBytes), caption: "Audio overview" },
        { assetId: "g-py", mimeType: "text/x-python", dataBase64: toB64(genPyBytes), caption: "analysis.py", provider: "OpenAI", model: "gpt-6.2-sol" },
        { assetId: "g-zip", mimeType: "application/zip", dataBase64: toB64(genZipBytes), caption: "bundle.zip", provider: "OpenAI", model: "gpt-6.2-sol" },
      ],
      true,
      undefined,
      1,
    );
    await chatStoreManager.flushAll();

    // Verify ALL 10 attachments exist (1 chat JSON + 5 user uploads + 4 generated outputs) with exact extensions & dbSyncState = 0
    const allAtts = paper.getAttachments().map((id) => env.items.get(id)!);
    expect(allAtts.map((a) => a.attachmentFilename).sort()).toEqual([
      PRISM_CHAT_FILENAME,
      `${PRISM_CHAT_MEDIA_PREFIX}g-aud.mp3`,
      `${PRISM_CHAT_MEDIA_PREFIX}g-img.png`,
      `${PRISM_CHAT_MEDIA_PREFIX}g-py.py`,
      `${PRISM_CHAT_MEDIA_PREFIX}g-zip.zip`,
      `${PRISM_CHAT_MEDIA_PREFIX}u-csv.csv`,
      `${PRISM_CHAT_MEDIA_PREFIX}u-img.png`,
      `${PRISM_CHAT_MEDIA_PREFIX}u-pdf.pdf`,
      `${PRISM_CHAT_MEDIA_PREFIX}u-pq.parquet`,
      `${PRISM_CHAT_MEDIA_PREFIX}u-xlsx.xlsx`,
    ]);
    for (const att of allAtts) {
      expect(att.dbSyncState).toBe(0);
    }

    // 3. Upload to simulated cloud, wipe local files + switch to Device B (on-demand download mode)
    const uploadedKeys = await env.simulateZoteroUploadSync();
    expect(uploadedKeys).toHaveLength(10);
    for (const att of allAtts) {
      const storagePath = env.fs.join(env.dataDir, "storage", att.key, att.attachmentFilename!);
      await env.fs.remove(storagePath, { ignoreAbsent: true });
      att._attachmentSyncState = 1; // SYNC_STATE_TO_DOWNLOAD
      att.dbSyncState = 1;
    }
    env.profileDir = "/profile-device-b";
    env.downloadCalls = [];

    const loadedB = await chatStoreManager.loadStore(paper.key, "paper", "attachment", 1);
    expect(env.downloadCalls).toHaveLength(10);

    // Every single uploaded & generated file hydrates with 100% exact bytes (including full >32KB CSV!)
    expect(loadedB.mediaDataUrls["u-img"]).toBe(`data:image/png;base64,${toB64(userImgBytes)}`);
    expect(loadedB.mediaDataUrls["u-pdf"]).toBe(`data:application/pdf;base64,${toB64(userPdfBytes)}`);
    expect(loadedB.mediaDataUrls["u-csv"]).toBe(`data:text/csv;base64,${toB64(largeCsvBytes)}`);
    expect(loadedB.mediaDataUrls["u-xlsx"]).toBe(
      `data:application/vnd.openxmlformats-officedocument.spreadsheetml.sheet;base64,${toB64(userXlsxBytes)}`,
    );
    expect(loadedB.mediaDataUrls["u-pq"]).toBe(
      `data:application/vnd.apache.parquet;base64,${toB64(userParquetBytes)}`,
    );
    expect(loadedB.mediaDataUrls["g-img"]).toBe(`data:image/png;base64,${toB64(genImgBytes)}`);
    expect(loadedB.mediaDataUrls["g-aud"]).toBe(`data:audio/mpeg;base64,${toB64(genAudioBytes)}`);
    expect(loadedB.mediaDataUrls["g-py"]).toBe(`data:text/x-python;base64,${toB64(genPyBytes)}`);
    expect(loadedB.mediaDataUrls["g-zip"]).toBe(`data:application/zip;base64,${toB64(genZipBytes)}`);

    // Every single structured chat object round-trips losslessly!
    const sessB = loadedB.store.sessions["sess-all"]!;
    const u1B = sessB.nodes["u1"]!;
    const a1B = sessB.nodes["a1"]!;
    const a2B = sessB.nodes["a2-err"]!;
    expect(u1B.parts.some((p) => p.type === "pdf_crop_ref" && p.caption === "Table 2 crop")).toBe(true);
    expect(u1B.attachedQuotes).toEqual([{ text: "Key ablation claim", pageNumber: 4 }]);
    expect(u1B.attachedMentions?.[0]?.key).toBe("REF1");
    expect(u1B.attachedCommands?.[0]?.trigger).toBe("/summarize");
    expect(a1B.reasoning).toBe("Verified all columns and ran regression.");
    expect(a1B.reasoningDurationMs).toBe(4_320);
    expect(a1B.usage?.reasoningTokens).toBe(1_100);
    expect(a1B.toolActivities?.[0]?.codeExecution).toEqual({
      language: "python",
      code: "print('mean=42.5')",
      stdout: "mean=42.5\n",
      exitCode: 0,
    });
    expect(a1B.citations?.[0]?.quoteSnippet).toBe("Key ablation claim");
    expect(a1B.proposals?.[0]?.status).toBe("committed");
    expect(a1B.clarifications?.[0]?.status).toBe("answered");
    expect(a2B.errorCode).toBe("context_length");
    expect(a2B.errorAction).toBe("compact");

    // 4. Switch to Note storage mode: JSON moves into chained Zotero Note(s) while ALL 9 media/file attachments stay synced!
    chatStoreManager.scheduleSave(loadedB.store, "note", [], true, undefined, 1);
    await chatStoreManager.flushAll();
    expect(paper.getNotes().length).toBeGreaterThanOrEqual(1);
    expect(paper.getAttachments()).toHaveLength(9);

    env.profileDir = "/profile-device-c";
    const loadedC = await chatStoreManager.loadStore(paper.key, "paper", "note", 1);
    expect(Object.keys(loadedC.mediaDataUrls).sort()).toEqual([
      "g-aud",
      "g-img",
      "g-py",
      "g-zip",
      "u-csv",
      "u-img",
      "u-pdf",
      "u-pq",
      "u-xlsx",
    ]);
    expect(loadedC.store.sessions["sess-all"]?.nodes["a1"]?.usage?.reasoningTokens).toBe(1_100);
    expect(loadedC.store.sessions["sess-all"]?.nodes["a1"]?.toolActivities?.[0]?.codeExecution?.stdout).toBe(
      "mean=42.5\n",
    );

    // 5. Deleting the session cleanly purges the note AND all 9 synced media/file attachments!
    const deleted = deleteSessionsFromStore(loadedC.store, {
      sessionId: "sess-all",
      defaultScope: "paper",
      now: 30_000,
    });
    const purgeRes = await chatStoreManager.deleteSessionAndSync(
      deleted.store,
      "note",
      undefined,
      1,
      { deletedSessionId: "sess-all" },
    );
    expect(purgeRes.purgedItem).toBe(true);
    expect(paper.getNotes()).toHaveLength(0);
    expect(paper.getAttachments()).toHaveLength(0);
  });

  it("lazily hydrates only active-branch visuals on paper open, skips no-op sync flushes, and cleans up inFlightWrites", async () => {
    const paper = env.createItem({
      itemType: "journalArticle",
      key: "PAPER_PERF_1",
      title: "Fast Switch Paper",
    });

    const activeImgBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4]);
    const inactiveImgBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 5, 6, 7, 8]);
    const heavyPdfBytes = new Uint8Array(64 * 1024).fill(0x25);
    const toB64 = (bytes: Uint8Array) => {
      let s = "";
      for (let i = 0; i < bytes.length; i += 1) s += String.fromCharCode(bytes[i]!);
      return btoa(s);
    };

    let activeSess = createEmptySession("paper", "Active Session", 10_000, "sess-active");
    activeSess = appendNode(activeSess, {
      id: "u-active",
      parentId: null,
      role: "user",
      parts: [
        { type: "markdown", text: "Inspect figure and heavy attachment" },
        { type: "media_ref", assetId: "img-active", mimeType: "image/png", caption: "Active fig" },
        {
          type: "file_ref",
          assetId: "pdf-heavy",
          name: "appendix.pdf",
          mimeType: "application/pdf",
          kind: "pdf",
          byteSize: heavyPdfBytes.byteLength,
          source: "user",
        },
      ],
      now: 10_001,
    }).session;

    let inactiveSess = createEmptySession("paper", "Older Session", 9_000, "sess-inactive");
    inactiveSess = appendNode(inactiveSess, {
      id: "u-old",
      parentId: null,
      role: "user",
      parts: [
        { type: "markdown", text: "Older screenshot" },
        { type: "media_ref", assetId: "img-inactive", mimeType: "image/png", caption: "Old fig" },
      ],
      now: 9_001,
    }).session;

    const store: PaperChatStore = {
      schemaVersion: 1,
      paperItemKey: paper.key,
      activeSessionId: "sess-active",
      updatedAt: 10_001,
      sessions: {
        "sess-active": activeSess,
        "sess-inactive": inactiveSess,
      },
    };

    chatStoreManager.scheduleSave(
      store,
      "attachment",
      [
        { assetId: "img-active", mimeType: "image/png", dataBase64: toB64(activeImgBytes) },
        { assetId: "img-inactive", mimeType: "image/png", dataBase64: toB64(inactiveImgBytes) },
        {
          assetId: "pdf-heavy",
          mimeType: "application/pdf",
          dataBase64: toB64(heavyPdfBytes),
          caption: "appendix.pdf",
        },
      ],
      true,
      undefined,
      1,
    );
    await chatStoreManager.flushAll();

    // `inFlightWrites` must not leak entries after settlement and self-write guard must be balanced
    const internals = chatStoreManager as unknown as {
      inFlightWrites: Map<string, Promise<void>>;
    };
    expect(internals.inFlightWrites.size).toBe(0);
    expect(chatStoreManager.isSelfWriteActive()).toBe(false);

    // Simulate cloud sync marking JSON attachment IN_SYNC (2)
    await env.simulateZoteroUploadSync();
    const jsonAtt = paper.getAttachments().find((id) => {
      const it = env.items.get(id);
      return it?.hasTag(PRISM_CHAT_STORE_TAG);
    });
    expect(jsonAtt).toBeDefined();
    expect(env.items.get(jsonAtt!)?.dbSyncState).toBe(2);

    // 1. `hydrateMedia: "none"` skips all media hydration
    const noneLoaded = await chatStoreManager.loadStore(paper.key, "paper", "attachment", 1, {
      hydrateMedia: "none",
    });
    expect(Object.keys(noneLoaded.mediaDataUrls)).toEqual([]);

    // 2. `hydrateMedia: "active-visuals"` ONLY hydrates `img-active` (skips binary `pdf-heavy` & inactive `img-inactive`)
    const activeLoaded = await chatStoreManager.loadStore(paper.key, "paper", "attachment", 1, {
      hydrateMedia: "active-visuals",
    });
    expect(Object.keys(activeLoaded.mediaDataUrls)).toEqual(["img-active"]);
    expect(activeLoaded.mediaDataUrls["img-active"]).toBe(
      `data:image/png;base64,${toB64(activeImgBytes)}`,
    );

    // 3. On-demand hydration fetches inactive session images and binary files cleanly when requested
    const lazyUrls = await chatStoreManager.hydrateSpecificAssets(
      paper.key,
      activeLoaded.store,
      ["img-inactive"],
      1,
    );
    expect(lazyUrls["img-inactive"]).toBe(`data:image/png;base64,${toB64(inactiveImgBytes)}`);

    const downloadedPdf = await chatStoreManager.readStoredMediaBytes(
      paper.key,
      "paper",
      "pdf-heavy",
      "application/pdf",
      "appendix.pdf",
      1,
    );
    expect(downloadedPdf?.byteLength).toBe(heavyPdfBytes.byteLength);

    // 4. Scheduling an equivalent save with no pending media & matching adapter is a no-op (never re-dirties SQLite/WebDAV)
    chatStoreManager.scheduleSave(activeLoaded.store, "attachment", [], true, undefined, 1);
    await chatStoreManager.flushAll();
    expect(env.items.get(jsonAtt!)?.dbSyncState).toBe(2);
    expect(internals.inFlightWrites.size).toBe(0);
  });
});
