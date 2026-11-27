import { afterEach, describe, expect, it } from "vitest";
import {
  AGENT_APPROVAL_OPERATIONS,
  AGENT_READ_OPERATIONS,
  AGENT_WRITE_OPERATIONS,
  composeMcpSafetyPolicy,
  countAutoExecuteOperations,
  createCategoryAgentApprovalPolicy,
  createUniformAgentApprovalPolicy,
  decomposeMcpSafetyPolicy,
  DEFAULT_AGENT_APPROVAL_POLICY,
  doesMcpToolRequireApproval,
  getAgentOperationCategory,
  getBuiltinReadOperationForTool,
  getCategoryApprovalState,
  parseAgentApprovalPolicyPref,
  sanitizeAgentApprovalPolicy,
  setCategoryApprovalMode,
  shouldAutoExecuteOperation,
} from "../../src/core/agentApproval";
import type { ApprovalProposal, ReadingContextSnapshot } from "../../src/core/types";
import { executeBuiltinZoteroTool } from "../../src/host/builtinTools";
import { libraryMutationManager } from "../../src/host/libraryMutationManager";
import { mcpClientManager } from "../../src/host/mcpClientManager";
import { inboundMcpServer } from "../../src/host/mcpServer";

interface MockCollection {
  id: number;
  key: string;
  libraryID: number;
  name: string;
  parentID: number | false;
  deleted: boolean;
  getChildItems: (asIDs?: boolean) => MockItem[];
  save: () => Promise<number>;
  saveTx: () => Promise<number>;
  eraseTx: () => Promise<void>;
}

interface MockItem {
  id: number;
  key: string;
  libraryID: number;
  itemType: string;
  deleted: boolean;
  parentID?: number;
  parentKey?: string;
  parentItem?: MockItem | null;
  readOnly?: boolean;
  fields: Record<string, string>;
  creators: Array<{
    firstName?: string;
    lastName?: string;
    fieldMode?: number;
    creatorType?: string;
    creatorTypeID?: number;
  }>;
  tags: Array<{ tag: string; type?: number }>;
  collections: number[];
  noteHtml: string;
  isRegularItem: () => boolean;
  isNote: () => boolean;
  isAttachment: () => boolean;
  isAnnotation: () => boolean;
  isEditable: () => boolean;
  getField: (field: string) => string;
  setField: (field: string, value: string) => void;
  setType: (typeID: number) => void;
  getCreators: () => MockItem["creators"];
  setCreators: (next: MockItem["creators"]) => void;
  getTags: () => Array<{ tag: string; type?: number }>;
  hasTag: (name: string) => boolean;
  addTag: (name: string) => boolean;
  removeTag: (name: string) => boolean;
  getCollections: () => number[];
  addToCollection: (idOrKey: number | string) => void;
  removeFromCollection: (idOrKey: number | string) => void;
  getNotes: (includeTrashed?: boolean) => number[];
  getAttachments: (includeTrashed?: boolean) => number[];
  getNote: () => string;
  setNote: (html: string) => void;
  getNoteTitle: () => string;
  save: () => Promise<number>;
  saveTx: () => Promise<number>;
}

const ITEM_TYPE_MAP: Record<string, number> = {
  journalArticle: 1,
  conferencePaper: 2,
  preprint: 3,
  book: 4,
  bookSection: 5,
  thesis: 6,
  note: 14,
  attachment: 15,
};

const VALID_FIELDS_BY_TYPE: Record<number, Set<string>> = {
  1: new Set([
    "title",
    "date",
    "publicationTitle",
    "DOI",
    "url",
    "abstractNote",
    "volume",
    "issue",
    "pages",
    "language",
    "shortTitle",
    "extra",
  ]),
  2: new Set([
    "title",
    "date",
    "proceedingsTitle",
    "conferenceName",
    "DOI",
    "url",
    "abstractNote",
    "volume",
    "pages",
    "publisher",
    "place",
    "language",
    "shortTitle",
    "extra",
  ]),
  3: new Set([
    "title",
    "date",
    "repository",
    "archiveID",
    "DOI",
    "url",
    "abstractNote",
    "language",
    "shortTitle",
    "extra",
  ]),
};

const FIELD_IDS: Record<string, number> = {
  title: 1,
  date: 2,
  publicationTitle: 3,
  proceedingsTitle: 4,
  conferenceName: 5,
  repository: 6,
  archiveID: 7,
  DOI: 8,
  url: 9,
  abstractNote: 10,
  volume: 11,
  issue: 12,
  pages: 13,
  publisher: 14,
  place: 15,
  language: 16,
  shortTitle: 17,
  extra: 18,
};

const FIELD_NAMES_BY_ID: Record<number, string> = Object.fromEntries(
  Object.entries(FIELD_IDS).map(([name, id]) => [id, name]),
);

function createMockZoteroEnv() {
  let nextId = 100;
  let nextColId = 500;
  const itemsById = new Map<number, MockItem>();
  const colsById = new Map<number, MockCollection>();
  const prefsStore = new Map<string, unknown>();

  const findColByLibAndKey = (libraryID: number, key: string): MockCollection | undefined =>
    Array.from(colsById.values()).find(
      (c) => !c.deleted && c.libraryID === libraryID && c.key === key,
    );

  const createCollection = (opts: {
    id?: number;
    key?: string;
    libraryID: number;
    name: string;
    parentID?: number | false;
  }): MockCollection => {
    const id = opts.id ?? ++nextColId;
    const key = opts.key ?? `COL${String(id).padStart(5, "0")}`;
    const col: MockCollection = {
      id,
      key,
      libraryID: opts.libraryID,
      name: opts.name,
      parentID: opts.parentID ?? false,
      deleted: false,
      getChildItems: () =>
        Array.from(itemsById.values()).filter(
          (it) => !it.deleted && it.libraryID === col.libraryID && it.collections.includes(col.id),
        ),
      save: async () => {
        colsById.set(col.id, col);
        return col.id;
      },
      saveTx: async () => {
        colsById.set(col.id, col);
        return col.id;
      },
      eraseTx: async () => {
        col.deleted = true;
        colsById.delete(col.id);
      },
    };
    colsById.set(col.id, col);
    return col;
  };

  const createItem = (opts: {
    id?: number;
    key?: string;
    libraryID?: number;
    itemType: string;
    fields?: Record<string, string>;
    creators?: MockItem["creators"];
    tags?: string[];
    collections?: number[];
    noteHtml?: string;
    parentID?: number;
    readOnly?: boolean;
  }): MockItem => {
    const id = opts.id ?? ++nextId;
    const key = opts.key ?? `ITM${String(id).padStart(5, "0")}`;
    const item: MockItem = {
      id,
      key,
      libraryID: opts.libraryID ?? 1,
      itemType: opts.itemType,
      deleted: false,
      parentID: opts.parentID,
      parentKey: opts.parentID ? itemsById.get(opts.parentID)?.key : undefined,
      parentItem: opts.parentID ? (itemsById.get(opts.parentID) ?? null) : null,
      readOnly: opts.readOnly,
      fields: { ...(opts.fields ?? {}) },
      creators: [...(opts.creators ?? [])],
      tags: (opts.tags ?? []).map((tag) => ({ tag, type: 0 })),
      collections: [...(opts.collections ?? [])],
      noteHtml: opts.noteHtml ?? "",
      isRegularItem: () => item.itemType !== "note" && item.itemType !== "attachment",
      isNote: () => item.itemType === "note",
      isAttachment: () => item.itemType === "attachment",
      isAnnotation: () => false,
      isEditable: () => !item.readOnly,
      getField: (field) => {
        const typeId = ITEM_TYPE_MAP[item.itemType];
        const allowed = typeId ? VALID_FIELDS_BY_TYPE[typeId] : undefined;
        if (allowed && !allowed.has(field)) {
          throw new Error(`'${field}' is not a valid field for type '${item.itemType}'`);
        }
        return item.fields[field] ?? "";
      },
      setField: (field, value) => {
        const typeId = ITEM_TYPE_MAP[item.itemType];
        const allowed = typeId ? VALID_FIELDS_BY_TYPE[typeId] : undefined;
        if (allowed && !allowed.has(field)) {
          throw new Error(`'${field}' is not a valid field for type '${item.itemType}'`);
        }
        item.fields[field] = value;
      },
      setType: (typeID) => {
        const entry = Object.entries(ITEM_TYPE_MAP).find(([, v]) => v === typeID);
        if (!entry) throw new Error(`Invalid item type ID ${typeID}`);
        item.itemType = entry[0];
        const allowed = VALID_FIELDS_BY_TYPE[typeID];
        if (allowed) {
          for (const k of Object.keys(item.fields)) {
            if (!allowed.has(k)) delete item.fields[k];
          }
        }
      },
      getCreators: () => [...item.creators],
      setCreators: (next) => {
        item.creators = [...next];
      },
      getTags: () => [...item.tags],
      hasTag: (name) => item.tags.some((t) => t.tag === name),
      addTag: (name) => {
        if (!item.tags.some((t) => t.tag === name)) {
          item.tags.push({ tag: name, type: 0 });
          return true;
        }
        return false;
      },
      removeTag: (name) => {
        const before = item.tags.length;
        item.tags = item.tags.filter((t) => t.tag !== name);
        return item.tags.length !== before;
      },
      getCollections: () => [...item.collections],
      addToCollection: (idOrKey) => {
        const colId =
          typeof idOrKey === "number"
            ? idOrKey
            : (findColByLibAndKey(item.libraryID, idOrKey)?.id ?? -1);
        if (colId > 0 && !item.collections.includes(colId)) {
          item.collections.push(colId);
        }
      },
      removeFromCollection: (idOrKey) => {
        const colId =
          typeof idOrKey === "number"
            ? idOrKey
            : (findColByLibAndKey(item.libraryID, idOrKey)?.id ?? -1);
        item.collections = item.collections.filter((c) => c !== colId);
      },
      getNotes: () =>
        Array.from(itemsById.values())
          .filter(
            (n) =>
              !n.deleted &&
              n.isNote() &&
              n.libraryID === item.libraryID &&
              (n.parentID === item.id || n.parentKey === item.key),
          )
          .map((n) => n.id),
      getAttachments: () => [],
      getNote: () => item.noteHtml,
      setNote: (html) => {
        item.noteHtml = html;
      },
      getNoteTitle: () =>
        item.noteHtml
          .replace(/<[^>]+>/g, " ")
          .replace(/\s+/g, " ")
          .trim()
          .slice(0, 60),
      save: async () => {
        if (item.parentID) {
          const parent = itemsById.get(item.parentID) ?? null;
          item.parentItem = parent;
          item.parentKey = parent?.key;
        } else if (item.parentKey) {
          const parent = Array.from(itemsById.values()).find(
            (it) => it.libraryID === item.libraryID && it.key === item.parentKey,
          );
          item.parentID = parent?.id;
          item.parentItem = parent ?? null;
        }
        itemsById.set(item.id, item);
        return item.id;
      },
      saveTx: async () => item.save(),
    };
    itemsById.set(item.id, item);
    return item;
  };

  function FakeItemCtor(this: Record<string, unknown>, itemType: string) {
    const created = createItem({ itemType, libraryID: 1 });
    // Remove until saved
    itemsById.delete(created.id);
    Object.assign(this, created);
    return created;
  }

  function FakeCollectionCtor(
    this: Record<string, unknown>,
    opts: { libraryID?: number; name?: string; parentID?: number | false } = {},
  ) {
    const created = createCollection({
      libraryID: opts.libraryID ?? 1,
      name: opts.name ?? "",
      parentID: opts.parentID ?? false,
    });
    colsById.delete(created.id);
    Object.assign(this, created);
    return created;
  }

  const mockZotero = {
    Libraries: { userLibraryID: 1 },
    Prefs: {
      get: (key: string) => prefsStore.get(key),
      set: (key: string, val: unknown) => {
        prefsStore.set(key, val);
      },
    },
    DB: {
      executeTransaction: async (fn: () => Promise<void>) => {
        await fn();
      },
    },
    Item: FakeItemCtor,
    Collection: FakeCollectionCtor,
    ItemTypes: {
      getID: (name: string) => ITEM_TYPE_MAP[name] ?? false,
      getName: (id: number) =>
        Object.entries(ITEM_TYPE_MAP).find(([, v]) => v === id)?.[0] ?? false,
      getTypes: () => Object.entries(ITEM_TYPE_MAP).map(([name, id]) => ({ id, name })),
    },
    ItemFields: {
      getID: (name: string) => FIELD_IDS[name] ?? false,
      getName: (id: number) => FIELD_NAMES_BY_ID[id] ?? false,
      isValidForType: (field: string | number, itemTypeID: number) => {
        const fieldName = typeof field === "number" ? FIELD_NAMES_BY_ID[field] : field;
        return Boolean(fieldName && VALID_FIELDS_BY_TYPE[itemTypeID]?.has(fieldName));
      },
      getFieldIDFromTypeAndBase: (itemTypeID: number, baseField: string | number) => {
        const baseName = typeof baseField === "number" ? FIELD_NAMES_BY_ID[baseField] : baseField;
        if (baseName === "publicationTitle") {
          if (itemTypeID === ITEM_TYPE_MAP.conferencePaper) return FIELD_IDS.proceedingsTitle;
          if (itemTypeID === ITEM_TYPE_MAP.preprint) return FIELD_IDS.repository;
        }
        return false;
      },
      getItemTypeFields: (itemTypeID: number) =>
        Array.from(VALID_FIELDS_BY_TYPE[itemTypeID] ?? [])
          .map((n) => FIELD_IDS[n])
          .filter((x): x is number => typeof x === "number"),
    },
    Items: {
      get: (id: number) => itemsById.get(id) ?? false,
      getAsync: async (ids: number | number[]) =>
        Array.isArray(ids)
          ? ids.map((id) => itemsById.get(id)).filter(Boolean)
          : (itemsById.get(ids) ?? false),
      getByLibraryAndKey: (libId: number, key: string) =>
        Array.from(itemsById.values()).find((it) => it.libraryID === libId && it.key === key) ??
        false,
      getByLibraryAndKeyAsync: async (libId: number, key: string) =>
        Array.from(itemsById.values()).find((it) => it.libraryID === libId && it.key === key) ??
        false,
      getAll: async (libId: number) =>
        Array.from(itemsById.values()).filter((it) => !it.deleted && it.libraryID === libId),
      erase: async (ids: number[]) => {
        for (const id of ids) {
          const it = itemsById.get(id);
          if (it) {
            it.deleted = true;
            itemsById.delete(id);
          }
        }
      },
    },
    Collections: {
      get: (id: number) => colsById.get(id) ?? false,
      getByLibrary: (libId: number) =>
        Array.from(colsById.values()).filter((c) => !c.deleted && c.libraryID === libId),
      getByLibraryAndKey: (libId: number, key: string) =>
        findColByLibAndKey(libId, key) ?? false,
    },
    Tags: {
      getID: () => false,
      init: async () => {},
    },
  };

  return {
    mockZotero,
    itemsById,
    colsById,
    prefsStore,
    createCollection,
    createItem,
  };
}

function makePinnedContext(overrides: Partial<ReadingContextSnapshot>): ReadingContextSnapshot {
  return {
    source: "library",
    itemKey: null,
    attachmentKey: null,
    libraryID: 1,
    title: null,
    authorsSummary: null,
    year: null,
    collectionName: null,
    collectionKey: null,
    itemCollectionKeys: [],
    currentPage: null,
    totalPages: null,
    readerType: null,
    sectionLabel: null,
    locationCfi: null,
    estimatedPaperTokens: 0,
    selectedText: null,
    viewportPassage: null,
    ...overrides,
  };
}

describe("End-to-end paper tools workflow (assign collections, tags, metadata, notes, Group Libraries, Undo)", () => {
  const originalZotero = (globalThis as { Zotero?: unknown }).Zotero;

  afterEach(() => {
    libraryMutationManager.destroy();
    if (originalZotero === undefined) {
      delete (globalThis as { Zotero?: unknown }).Zotero;
    } else {
      (globalThis as { Zotero?: unknown }).Zotero = originalZotero;
    }
  });

  it("supports assign_collections by hierarchical path, createIfMissing nested subcollection, Group Library, and atomic Undo", async () => {
    const env = createMockZoteroEnv();
    (globalThis as { Zotero?: unknown }).Zotero = env.mockZotero;

    // Group Library (libraryID = 7)
    const rootCol = env.createCollection({ key: "GRP_ROOT", libraryID: 7, name: "Embodied AI" });
    const childCol = env.createCollection({
      key: "GRP_VLA",
      libraryID: 7,
      name: "VLA",
      parentID: rootCol.id,
    });
    const oldCol = env.createCollection({ key: "GRP_OLD", libraryID: 7, name: "Inbox" });
    const paper = env.createItem({
      key: "GRP_PAPER1",
      libraryID: 7,
      itemType: "preprint",
      fields: { title: "OpenVLA-2", repository: "arXiv", date: "2025" },
      collections: [oldCol.id],
      tags: ["robotics"],
    });

    const ctx = makePinnedContext({
      itemKey: paper.key,
      libraryID: 7,
      title: "OpenVLA-2",
    });

    // 1. list_library_taxonomy returns hierarchical paths in the Group Library
    const taxRes = await executeBuiltinZoteroTool(
      {} as Window,
      { id: "c1", name: "list_library_taxonomy", argumentsJson: "{}", parsedArguments: {} },
      { pinnedContext: ctx },
    );
    const taxonomy = JSON.parse(taxRes.content) as {
      collections: Array<{ key: string; path: string }>;
    };
    expect(taxonomy.collections.map((c) => c.path)).toContain("Embodied AI / VLA");

    // 2. get_active_paper_metadata includes current collections & preprint venue
    const metaRes = await executeBuiltinZoteroTool(
      {} as Window,
      { id: "c2", name: "get_active_paper_metadata", argumentsJson: "{}", parsedArguments: {} },
      { pinnedContext: ctx },
    );
    const metaJson = JSON.parse(metaRes.content) as {
      venue: string;
      collections: Array<{ key: string; path: string }>;
    };
    expect(metaJson.venue).toBe("arXiv");
    expect(metaJson.collections).toEqual([{ key: "GRP_OLD", name: "Inbox", path: "Inbox" }]);

    // 3. Unrecognized collection without createIfMissing reports the exact missing name
    const missingRes = await executeBuiltinZoteroTool(
      {} as Window,
      {
        id: "c3",
        name: "assign_collections",
        argumentsJson: "{}",
        parsedArguments: {
          assignments: [{ itemKey: paper.key, addCollections: ["Nonexistent Folder"] }],
        },
      },
      { pinnedContext: ctx },
    );
    expect(missingRes.isError).toBe(true);
    expect(missingRes.content).toContain("Nonexistent Folder");

    // 4. Assign by hierarchical path + create nested new subcollection + remove old collection
    let stagedProposal: ApprovalProposal | undefined;
    const assignRes = await executeBuiltinZoteroTool(
      {} as Window,
      {
        id: "c4",
        name: "assign_collections",
        argumentsJson: "{}",
        parsedArguments: {
          createIfMissing: true,
          assignments: [
            {
              itemKey: paper.key,
              addCollections: ["Embodied AI / VLA", "Embodied AI / VLA / Benchmarks"],
              removeCollections: ["Inbox"],
            },
          ],
        },
      },
      {
        pinnedContext: ctx,
        onProposalCreated: (p) => {
          stagedProposal = p;
        },
      },
    );
    expect(assignRes.isError).toBeFalsy();
    expect(stagedProposal?.libraryID).toBe(7);
    expect(stagedProposal?.collectionDiffs?.[0]?.addCollections).toHaveLength(2);
    expect(stagedProposal?.collectionDiffs?.[0]?.addCollections[1]?.isNew).toBe(true);

    // Commit -> paper moves to VLA + newly created Benchmarks (parent = VLA), leaves Inbox
    const committed = await libraryMutationManager.commitProposal(stagedProposal!.id, {});
    expect(committed?.status).toBe("committed");
    expect(paper.collections).toContain(childCol.id);
    expect(paper.collections).not.toContain(oldCol.id);
    const createdBenchCol = Array.from(env.colsById.values()).find(
      (c) => c.name === "Benchmarks" && c.libraryID === 7,
    );
    expect(createdBenchCol).toBeDefined();
    expect(createdBenchCol?.parentID).toBe(childCol.id);
    expect(paper.collections).toContain(createdBenchCol!.id);

    // Undo -> paper returns to Inbox, leaves VLA & Benchmarks, AND newly created Benchmarks collection is erased
    const undone = await libraryMutationManager.undoProposal(stagedProposal!.id);
    expect(undone?.status).toBe("undone");
    expect(paper.collections).toEqual([oldCol.id]);
    expect(env.colsById.has(createdBenchCol!.id)).toBe(false);
  });

  it("supports manage_tags with case-insensitive removal, Group Library, and atomic Undo", async () => {
    const env = createMockZoteroEnv();
    (globalThis as { Zotero?: unknown }).Zotero = env.mockZotero;

    const paper = env.createItem({
      key: "TAG_ITEM",
      libraryID: 5,
      itemType: "journalArticle",
      fields: { title: "Tagging Paper" },
      tags: ["Deep Learning", "Survey"],
    });
    const ctx = makePinnedContext({ itemKey: paper.key, libraryID: 5, title: "Tagging Paper" });

    let proposal: ApprovalProposal | undefined;
    const res = await executeBuiltinZoteroTool(
      {} as Window,
      {
        id: "t1",
        name: "manage_tags",
        argumentsJson: "{}",
        parsedArguments: {
          changes: [
            {
              addTags: ["Multimodal", "#survey"],
              removeTags: ["deep learning"],
            },
          ],
        },
      },
      {
        pinnedContext: ctx,
        onProposalCreated: (p) => {
          proposal = p;
        },
      },
    );
    expect(res.isError).toBeFalsy();
    expect(proposal?.tagDiffs?.[0]?.addTags).toEqual(["Multimodal"]);
    expect(proposal?.tagDiffs?.[0]?.removeTags).toEqual(["Deep Learning"]);

    const committed = await libraryMutationManager.commitProposal(proposal!.id, {});
    expect(committed?.status).toBe("committed");
    expect(paper.getTags().map((t) => t.tag)).toEqual(["Survey", "Multimodal"]);

    const undone = await libraryMutationManager.undoProposal(proposal!.id);
    expect(undone?.status).toBe("undone");
    expect(paper.getTags().map((t) => t.tag).sort()).toEqual(["Deep Learning", "Survey"]);
  });

  it("supports update_metadata with field aliases, numeric values, itemType conversion, authors, and full Undo", async () => {
    const env = createMockZoteroEnv();
    (globalThis as { Zotero?: unknown }).Zotero = env.mockZotero;

    const paper = env.createItem({
      key: "META_ITEM",
      libraryID: 1,
      itemType: "preprint",
      fields: {
        title: "COSMO",
        repository: "arXiv",
        archiveID: "arXiv:2201.00001",
        date: "2022",
      },
      creators: [{ creatorType: "author", firstName: "Old", lastName: "Author", fieldMode: 0 }],
    });
    const ctx = makePinnedContext({ itemKey: paper.key, libraryID: 1, title: "COSMO" });

    // 1. Invalid field on preprint (e.g. `issue`) alone fails cleanly instead of silent 0-field commit
    const invalidRes = await executeBuiltinZoteroTool(
      {} as Window,
      {
        id: "m0",
        name: "update_metadata",
        argumentsJson: "{}",
        parsedArguments: {
          updates: [{ fields: { issue: "4" } }],
        },
      },
      { pinnedContext: ctx },
    );
    expect(invalidRes.isError).toBe(true);
    expect(invalidRes.content).toContain("issue");

    // 2. Convert preprint -> conferencePaper + aliases (doi, venue, year as number, page) + authors
    let proposal: ApprovalProposal | undefined;
    const res = await executeBuiltinZoteroTool(
      {} as Window,
      {
        id: "m1",
        name: "update_metadata",
        argumentsJson: "{}",
        parsedArguments: {
          updates: [
            {
              itemType: "conferencePaper",
              authors: ["Ouyang, Xiaomin", "Guolian Xing"],
              fields: {
                doi: "https://doi.org/10.1145/3495243.3560519",
                venue: "ACM MobiCom",
                year: 2022,
                page: "324-337",
              },
            },
          ],
        },
      },
      {
        pinnedContext: ctx,
        onProposalCreated: (p) => {
          proposal = p;
        },
      },
    );
    expect(res.isError).toBeFalsy();
    expect(proposal).toBeDefined();

    const committed = await libraryMutationManager.commitProposal(proposal!.id, {});
    expect(committed?.status).toBe("committed");
    expect(paper.itemType).toBe("conferencePaper");
    expect(paper.fields.DOI).toBe("10.1145/3495243.3560519");
    expect(paper.fields.proceedingsTitle).toBe("ACM MobiCom");
    expect(paper.fields.pages).toBe("324-337");
    expect(paper.creators.map((c) => `${c.firstName} ${c.lastName}`)).toEqual([
      "Xiaomin Ouyang",
      "Guolian Xing",
    ]);

    // Undo restores preprint type, archiveID, repository, and original author!
    const undone = await libraryMutationManager.undoProposal(proposal!.id);
    expect(undone?.status).toBe("undone");
    expect(paper.itemType).toBe("preprint");
    expect(paper.fields.repository).toBe("arXiv");
    expect(paper.fields.archiveID).toBe("arXiv:2201.00001");
    expect(paper.creators).toEqual([
      { creatorType: "author", firstName: "Old", lastName: "Author", fieldMode: 0 },
    ]);
  });

  it("supports create_note, get_paper_notes, read_note_content, edit_note with string occurrenceIndex, Privacy Guard, and Undo", async () => {
    const env = createMockZoteroEnv();
    (globalThis as { Zotero?: unknown }).Zotero = env.mockZotero;

    const paper = env.createItem({
      key: "NOTE_PARENT",
      libraryID: 9,
      itemType: "journalArticle",
      fields: { title: "Multi-Library Note Paper" },
    });
    const ctx = makePinnedContext({
      itemKey: paper.key,
      libraryID: 9,
      title: "Multi-Library Note Paper",
    });

    // 1. Create child note in Group Library
    let createProposal: ApprovalProposal | undefined;
    const createRes = await executeBuiltinZoteroTool(
      {} as Window,
      {
        id: "n1",
        name: "create_note",
        argumentsJson: "{}",
        parsedArguments: {
          title: "Reading Notes",
          markdown: "First baseline result.\n\nSecond baseline result.",
          tags: ["notes"],
        },
      },
      {
        pinnedContext: ctx,
        onProposalCreated: (p) => {
          createProposal = p;
        },
      },
    );
    expect(createRes.isError).toBeFalsy();
    const committedCreate = await libraryMutationManager.commitProposal(createProposal!.id, {});
    expect(committedCreate?.status).toBe("committed");

    // 2. Discover note via get_paper_notes & inspect via read_note_content
    const listRes = await executeBuiltinZoteroTool(
      {} as Window,
      { id: "n2", name: "get_paper_notes", argumentsJson: "{}", parsedArguments: {} },
      { pinnedContext: ctx },
    );
    const listed = JSON.parse(listRes.content) as {
      notes: Array<{ noteKey: string; title: string }>;
    };
    expect(listed.notes).toHaveLength(1);
    const noteKey = listed.notes[0]!.noteKey;

    const readRes = await executeBuiltinZoteroTool(
      {} as Window,
      {
        id: "n3",
        name: "read_note_content",
        argumentsJson: "{}",
        parsedArguments: { noteKey },
      },
      { pinnedContext: ctx },
    );
    expect(readRes.isError).toBeFalsy();
    expect(readRes.content).toContain("Second baseline result.");

    // 3. Edit ONLY occurrence #2 using string occurrenceIndex: "1" (previously silently dropped!)
    let editProposal: ApprovalProposal | undefined;
    const editRes = await executeBuiltinZoteroTool(
      {} as Window,
      {
        id: "n4",
        name: "edit_note",
        argumentsJson: "{}",
        parsedArguments: {
          noteKey,
          findText: "baseline",
          replaceText: "SOTA",
          occurrenceIndex: "1",
        },
      },
      {
        pinnedContext: ctx,
        onProposalCreated: (p) => {
          editProposal = p;
        },
      },
    );
    expect(editRes.isError).toBeFalsy();
    expect(editProposal?.noteEdit?.selectedOccurrenceIndex).toBe(1);

    const committedEdit = await libraryMutationManager.commitProposal(editProposal!.id, {});
    expect(committedEdit?.status).toBe("committed");
    const updatedNote = await libraryMutationManager.readNoteByKey(noteKey, 9);
    expect(updatedNote?.text).toContain("First baseline result.");
    expect(updatedNote?.text).toContain("Second SOTA result.");

    // Undo edit restores exact prior HTML
    const undoneEdit = await libraryMutationManager.undoProposal(editProposal!.id);
    expect(undoneEdit?.status).toBe("undone");
    const restoredNote = await libraryMutationManager.readNoteByKey(noteKey, 9);
    expect(restoredNote?.text).toContain("Second baseline result.");

    // 4. Privacy Guard blocks read_note_content & inspect_library_metadata_issues on protected items for cloud providers
    paper.addTag("Confidential");
    env.prefsStore.set(
      "extensions.zotero.prism.privacyGuard",
      JSON.stringify({ enabled: true, protectedTags: ["Confidential"], protectedCollectionKeys: [] }),
    );
    const blockedNote = await executeBuiltinZoteroTool(
      {} as Window,
      {
        id: "n5",
        name: "read_note_content",
        argumentsJson: "{}",
        parsedArguments: { noteKey },
      },
      { pinnedContext: ctx, providerBaseUrl: "https://api.anthropic.com/v1" },
    );
    expect(blockedNote.isError).toBe(true);
    expect(blockedNote.content).toContain("Local-Only Privacy Guardrail");

    const blockedAudit = await executeBuiltinZoteroTool(
      {} as Window,
      {
        id: "n6",
        name: "inspect_library_metadata_issues",
        argumentsJson: "{}",
        parsedArguments: { itemKeys: [paper.key] },
      },
      { pinnedContext: ctx, providerBaseUrl: "https://api.openai.com/v1" },
    );
    expect(blockedAudit.isError).toBe(true);
    expect(blockedAudit.content).toContain("Local-Only Privacy Guardrail");
  });

  it("exposes and executes all Zotero read & mutation tools on the built-in Inbound MCP Server with mode and approval guards", async () => {
    const env = createMockZoteroEnv();
    const originalServices = (globalThis as { Services?: unknown }).Services;
    (globalThis as { Zotero?: unknown }).Zotero = {
      ...env.mockZotero,
      getMainWindow: () => null,
    };
    let approvedByPrompt = true;
    (globalThis as { Services?: unknown }).Services = {
      prompt: {
        confirm: () => approvedByPrompt,
      },
    };

    try {
      const rootCol = env.createCollection({ key: "MCP_ROOT", libraryID: 1, name: "AI Research" });
      const subCol = env.createCollection({
        key: "MCP_SUB",
        libraryID: 1,
        name: "Agents",
        parentID: rootCol.id,
      });
      const paper = env.createItem({
        key: "MCP_P1",
        libraryID: 1,
        itemType: "journalArticle",
        fields: { title: "Tool Use Benchmarks", date: "2025" },
        tags: ["evaluation"],
      });
      const note = env.createItem({
        key: "MCP_N1",
        libraryID: 1,
        itemType: "note",
        parentID: paper.id,
        noteHtml: "<p>Initial draft note about evaluation.</p>",
      });

      const postMcp = async (method: string, params?: Record<string, unknown>) => {
        const [status, , body] = await inboundMcpServer.handleHttpRequest({
          method: "POST",
          headers: { host: "127.0.0.1:23119" },
          remoteAddress: "127.0.0.1",
          data: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
        });
        return { status, json: JSON.parse(body) as Record<string, unknown> };
      };

      // 1. read-only mode lists read tools and blocks mutations
      inboundMcpServer.setMode("read-only");
      const roList = await postMcp("tools/list");
      expect(roList.status).toBe(200);
      const roNames = (
        (roList.json.result as { tools: Array<{ name: string }> }).tools
      ).map((t) => t.name);
      expect(roNames).toContain("get_active_paper_metadata");
      expect(roNames).toContain("get_paper_annotations");
      expect(roNames).toContain("inspect_library_metadata_issues");
      expect(roNames).not.toContain("assign_collections");
      expect(roNames).not.toContain("update_metadata");

      // Execute get_active_paper_metadata via MCP
      const metaResp = await postMcp("tools/call", {
        name: "get_active_paper_metadata",
        arguments: { itemKey: paper.key },
      });
      const metaText = (
        metaResp.json.result as { content: Array<{ text: string }>; isError: boolean }
      );
      expect(metaText.isError).toBe(false);
      expect(JSON.parse(metaText.content[0]!.text)).toMatchObject({
        itemKey: "MCP_P1",
        title: "Tool Use Benchmarks",
      });

      // 2. ask-for-approval mode exposes assign_collections, update_metadata, and edit_note
      inboundMcpServer.setMode("ask-for-approval");
      const fullList = await postMcp("tools/list");
      const fullNames = (
        (fullList.json.result as { tools: Array<{ name: string }> }).tools
      ).map((t) => t.name);
      expect(fullNames).toEqual(
        expect.arrayContaining([
          "assign_collections",
          "update_metadata",
          "edit_note",
          "manage_tags",
          "create_note",
        ]),
      );

      // Assign paper to "AI Research / Agents" via MCP
      const assignResp = await postMcp("tools/call", {
        name: "assign_collections",
        arguments: {
          assignments: [{ itemKey: paper.key, addCollections: ["AI Research / Agents"] }],
        },
      });
      const assignResult = assignResp.json.result as { content: Array<{ text: string }>; isError: boolean };
      expect(assignResult.isError).toBe(false);
      expect(paper.collections).toContain(subCol.id);

      // Update DOI metadata via MCP
      const updateResp = await postMcp("tools/call", {
        name: "update_metadata",
        arguments: {
          updates: [{ itemKey: paper.key, fields: { doi: "10.1145/mcp.test" } }],
        },
      });
      const updateResult = updateResp.json.result as { content: Array<{ text: string }>; isError: boolean };
      expect(updateResult.isError).toBe(false);
      expect(paper.getField("DOI")).toBe("10.1145/mcp.test");

      // Edit child note via MCP
      const editResp = await postMcp("tools/call", {
        name: "edit_note",
        arguments: {
          noteKey: note.key,
          findText: "Initial draft",
          replaceText: "Verified final",
        },
      });
      const editResult = editResp.json.result as { content: Array<{ text: string }>; isError: boolean };
      expect(editResult.isError).toBe(false);
      expect(note.getNote()).toContain("Verified final");

      // Denied user prompt blocks mutation cleanly
      approvedByPrompt = false;
      const deniedResp = await postMcp("tools/call", {
        name: "manage_tags",
        arguments: { changes: [{ itemKey: paper.key, addTags: ["blocked"] }] },
      });
      const deniedResult = deniedResp.json.result as { content: Array<{ text: string }>; isError: boolean };
      expect(deniedResult.isError).toBe(true);
      expect(paper.hasTag("blocked")).toBe(false);
    } finally {
      inboundMcpServer.destroy();
      if (originalServices === undefined) {
        delete (globalThis as { Services?: unknown }).Services;
      } else {
        (globalThis as { Services?: unknown }).Services = originalServices;
      }
    }
  });

  it("enforces per-operation Agent Approval Policy (Ask vs Auto-execute) with persisted prefs and atomic Undo", async () => {
    // 1. Pure policy helpers (Read defaults to auto, Write defaults to ask)
    expect(countAutoExecuteOperations(DEFAULT_AGENT_APPROVAL_POLICY, "read")).toBe(
      AGENT_READ_OPERATIONS.length,
    );
    expect(countAutoExecuteOperations(DEFAULT_AGENT_APPROVAL_POLICY, "write")).toBe(0);
    expect(countAutoExecuteOperations(DEFAULT_AGENT_APPROVAL_POLICY)).toBe(
      AGENT_READ_OPERATIONS.length,
    );
    expect(countAutoExecuteOperations(createUniformAgentApprovalPolicy("auto"))).toBe(
      AGENT_APPROVAL_OPERATIONS.length,
    );
    expect(countAutoExecuteOperations(createUniformAgentApprovalPolicy("ask"))).toBe(0);
    expect(
      sanitizeAgentApprovalPolicy({
        manage_tags: "auto",
        assign_collections: "invalid-mode",
        import_paper: "auto",
      }),
    ).toEqual({
      ...DEFAULT_AGENT_APPROVAL_POLICY,
      manage_tags: "auto",
      import_paper: "auto",
    });
    expect(parseAgentApprovalPolicyPref("not-valid-json")).toEqual(DEFAULT_AGENT_APPROVAL_POLICY);
    expect(shouldAutoExecuteOperation({ manage_tags: "auto" }, "manage_tags")).toBe(true);
    expect(shouldAutoExecuteOperation({ manage_tags: "auto" }, "update_metadata")).toBe(false);
    expect(shouldAutoExecuteOperation({ read_library: "ask" }, "read_library")).toBe(false);
    expect(shouldAutoExecuteOperation({ read_library: "ask" }, "web_lookup")).toBe(true);

    // 2. End-to-end Zotero execution driven by persisted pref
    const env = createMockZoteroEnv();
    (globalThis as { Zotero?: unknown }).Zotero = env.mockZotero;

    const col = env.createCollection({ key: "AUTO_COL", libraryID: 1, name: "Reading List" });
    const paper = env.createItem({
      key: "AUTO_P1",
      libraryID: 1,
      itemType: "journalArticle",
      fields: { title: "Autonomous Agents in Research", date: "2025" },
      tags: ["draft"],
    });
    const ctx = makePinnedContext({
      itemKey: paper.key,
      libraryID: 1,
      title: "Autonomous Agents in Research",
    });

    env.prefsStore.set(
      "extensions.zotero.prism.agentApprovalPolicy",
      JSON.stringify({
        manage_tags: "auto",
        assign_collections: "auto",
        update_metadata: "ask",
        create_note: "auto",
      }),
    );

    // A) manage_tags is configured as "auto" -> commits immediately, triggers onLibraryMutated, supports Undo
    const tagProposalStates: ApprovalProposal[] = [];
    let mutatedCount = 0;
    const tagRes = await executeBuiltinZoteroTool(
      {} as Window,
      {
        id: "auto-1",
        name: "manage_tags",
        argumentsJson: "{}",
        parsedArguments: {
          changes: [{ itemKey: paper.key, addTags: ["agent"], removeTags: ["draft"] }],
        },
      },
      {
        pinnedContext: ctx,
        onProposalCreated: (p) => tagProposalStates.push(p),
        onLibraryMutated: () => {
          mutatedCount += 1;
        },
      },
    );
    expect(tagRes.isError).toBeFalsy();
    expect(JSON.parse(tagRes.content)).toMatchObject({
      status: "auto_applied",
      appliedCount: 1,
    });
    expect(paper.hasTag("agent")).toBe(true);
    expect(paper.hasTag("draft")).toBe(false);
    expect(mutatedCount).toBe(1);
    const finalTagProposal = tagProposalStates[tagProposalStates.length - 1];
    expect(finalTagProposal?.status).toBe("committed");
    expect(finalTagProposal?.autoApplied).toBe(true);

    // One-click Undo cleanly reverts an auto-applied action!
    const undoneTags = await libraryMutationManager.undoProposal(finalTagProposal!.id);
    expect(undoneTags?.status).toBe("undone");
    expect(paper.hasTag("agent")).toBe(false);
    expect(paper.hasTag("draft")).toBe(true);

    // B) assign_collections is "auto" -> assigns immediately to "Reading List"
    let colProposal: ApprovalProposal | undefined;
    const colRes = await executeBuiltinZoteroTool(
      {} as Window,
      {
        id: "auto-2",
        name: "assign_collections",
        argumentsJson: "{}",
        parsedArguments: {
          assignments: [{ itemKey: paper.key, addCollections: ["Reading List"] }],
        },
      },
      {
        pinnedContext: ctx,
        onProposalCreated: (p) => {
          colProposal = p;
        },
      },
    );
    expect(JSON.parse(colRes.content)).toMatchObject({
      status: "auto_applied",
      appliedCount: 1,
    });
    expect(paper.collections).toContain(col.id);
    expect(colProposal?.autoApplied).toBe(true);

    // C) update_metadata is still "ask" -> stages pending card without touching Zotero
    let metaProposal: ApprovalProposal | undefined;
    const metaRes = await executeBuiltinZoteroTool(
      {} as Window,
      {
        id: "auto-3",
        name: "update_metadata",
        argumentsJson: "{}",
        parsedArguments: {
          updates: [{ itemKey: paper.key, fields: { doi: "10.1000/still-pending" } }],
        },
      },
      {
        pinnedContext: ctx,
        onProposalCreated: (p) => {
          metaProposal = p;
        },
      },
    );
    expect(JSON.parse(metaRes.content)).toMatchObject({
      status: "pending_user_approval",
    });
    expect(metaProposal?.status).toBe("pending");
    expect(metaProposal?.autoApplied).toBeFalsy();
    expect(paper.getField("DOI")).toBe("");
  });

  it("records importedItemKey on committed import_paper proposals and clears it on Undo", async () => {
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ results: [], data: [] }), {
        status: 404,
        headers: { "Content-Type": "application/json" },
      })) as typeof fetch;
    try {
      const env = createMockZoteroEnv();
      (globalThis as { Zotero?: unknown }).Zotero = {
        ...env.mockZotero,
        Attachments: {
          canFindPDFForItem: () => false,
        },
      };
      const col = env.createCollection({ key: "IMP_COL", libraryID: 1, name: "Transformers" });
      const ctx = makePinnedContext({ libraryID: 1 });

      let importProposal: ApprovalProposal | undefined;
      const proposeRes = await executeBuiltinZoteroTool(
        {} as Window,
        {
          id: "imp-1",
          name: "propose_import_paper",
          argumentsJson: "{}",
          parsedArguments: {
            papers: [
              {
                title: "Attention Is All You Need",
                authors: ["Ashish Vaswani", "Noam Shazeer"],
                year: 2017,
                venue: "NeurIPS",
                collections: ["Transformers"],
              },
            ],
          },
        },
        {
          pinnedContext: ctx,
          onProposalCreated: (p) => {
            importProposal = p;
          },
        },
      );
      expect(proposeRes.isError).toBeFalsy();
      expect(importProposal?.paperImports?.[0]?.importedItemKey).toBeUndefined();

      const committed = await libraryMutationManager.commitProposal(importProposal!.id, {});
      expect(committed?.status).toBe("committed");
      const importedKey = committed?.paperImports?.[0]?.importedItemKey;
      expect(importedKey).toBeTruthy();
      const createdItem = Array.from(env.itemsById.values()).find((it) => it.key === importedKey);
      expect(createdItem?.getField("title")).toBe("Attention Is All You Need");
      expect(createdItem?.collections).toContain(col.id);

      const undone = await libraryMutationManager.undoProposal(importProposal!.id);
      expect(undone?.status).toBe("undone");
      expect(undone?.paperImports?.[0]?.importedItemKey).toBeUndefined();
      expect(undone?.paperImports?.[0]?.importedAttachmentKey).toBeUndefined();
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it("handles deep nested collections with '/' in names, multi-level nested creation + Undo, and recursive parent search", async () => {
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ results: [], data: [] }), {
        status: 404,
        headers: { "Content-Type": "application/json" },
      })) as typeof fetch;
    try {
      const env = createMockZoteroEnv();
      (globalThis as { Zotero?: unknown }).Zotero = {
        ...env.mockZotero,
        Attachments: {
          canFindPDFForItem: () => false,
        },
      };

      const colAi = env.createCollection({
        key: "C_AI",
        libraryID: 1,
        name: "01 AI & ML Fundamentals",
      });
      const colLp = env.createCollection({
        key: "C_LP",
        libraryID: 1,
        name: "Learning Paradigms",
        parentID: colAi.id,
      });
      const colSelfUn = env.createCollection({
        key: "C_SU",
        libraryID: 1,
        name: "Self/Un Supervised Learning",
        parentID: colLp.id,
      });

      const existingPaper = env.createItem({
        key: "PAPER_EXISTING",
        libraryID: 1,
        itemType: "conferencePaper",
        fields: {
          title: "MoViD: Multimodal Video Distillation",
          date: "2024",
          proceedingsTitle: "CVPR",
        },
      });
      const ctx = makePinnedContext({ libraryID: 1, itemKey: existingPaper.key });

      // 1. Assigning to existing deep path containing '/' in the leaf name must attach to C_SU with ZERO new collections
      let assignProposal: ApprovalProposal | undefined;
      const assignRes = await executeBuiltinZoteroTool(
        {} as Window,
        {
          id: "hier-assign-1",
          name: "assign_collections",
          argumentsJson: "{}",
          parsedArguments: {
            createIfMissing: true,
            assignments: [
              {
                itemKey: existingPaper.key,
                addCollections: [
                  "01 AI & ML Fundamentals / Learning Paradigms / Self/Un Supervised Learning",
                ],
              },
            ],
          },
        },
        {
          pinnedContext: ctx,
          onProposalCreated: (p) => {
            assignProposal = p;
          },
        },
      );
      expect(assignRes.isError).toBeFalsy();
      expect(assignProposal?.collectionDiffs?.[0]?.addCollections).toEqual([
        expect.objectContaining({
          key: "C_SU",
          name: "Self/Un Supervised Learning",
          isNew: false,
        }),
      ]);
      const colCountBeforeAssign = env.colsById.size;
      const assignCommitted = await libraryMutationManager.commitProposal(assignProposal!.id, {});
      expect(assignCommitted?.status).toBe("committed");
      expect(env.colsById.size).toBe(colCountBeforeAssign);
      expect(existingPaper.collections).toContain(colSelfUn.id);

      // 2. Importing a new paper into the same deep slash-containing path must reuse C_SU with ZERO new collections
      let importProposal: ApprovalProposal | undefined;
      const importRes = await executeBuiltinZoteroTool(
        {} as Window,
        {
          id: "hier-imp-1",
          name: "propose_import_paper",
          argumentsJson: "{}",
          parsedArguments: {
            papers: [
              {
                title: "Cosmo: Contrastive Fusion Learning",
                authors: ["Xiaomin Ouyang"],
                year: 2022,
                venue: "MobiCom",
                collections: [
                  "01 AI & ML Fundamentals / Learning Paradigms / Self/Un Supervised Learning",
                ],
              },
            ],
          },
        },
        {
          pinnedContext: ctx,
          onProposalCreated: (p) => {
            importProposal = p;
          },
        },
      );
      expect(importRes.isError).toBeFalsy();
      expect(importProposal?.paperImports?.[0]?.collections).toEqual([
        expect.objectContaining({ key: "C_SU", isNew: false }),
      ]);
      const importCommitted = await libraryMutationManager.commitProposal(importProposal!.id, {});
      expect(importCommitted?.status).toBe("committed");
      expect(env.colsById.size).toBe(colCountBeforeAssign);
      const importedKey = importCommitted?.paperImports?.[0]?.importedItemKey;
      const importedItem = Array.from(env.itemsById.values()).find((it) => it.key === importedKey);
      expect(importedItem?.collections).toContain(colSelfUn.id);

      // 3. Searching parent collection ("01 AI & ML Fundamentals") must recursively find papers in grandchild C_SU
      const searchPapersRes = await executeBuiltinZoteroTool(
        {} as Window,
        {
          id: "hier-search-1",
          name: "search_library_papers",
          argumentsJson: "{}",
          parsedArguments: {
            collectionKey: "01 AI & ML Fundamentals",
            query: "Cosmo",
          },
        },
        { pinnedContext: ctx },
      );
      expect(searchPapersRes.isError).toBeFalsy();
      const searchPapersPayload = JSON.parse(searchPapersRes.content) as {
        count: number;
        papers: Array<{ itemKey: string }>;
      };
      expect(searchPapersPayload.count).toBe(1);
      expect(searchPapersPayload.papers[0]?.itemKey).toBe(importedKey);

      const searchMetaRes = await executeBuiltinZoteroTool(
        {} as Window,
        {
          id: "hier-search-2",
          name: "search_library_metadata",
          argumentsJson: "{}",
          parsedArguments: {
            collectionKey: colAi.key,
            query: "MoViD",
          },
        },
        { pinnedContext: ctx },
      );
      expect(searchMetaRes.isError).toBeFalsy();
      const searchMetaPayload = JSON.parse(searchMetaRes.content) as {
        count: number;
        papers: Array<{ itemKey: string }>;
      };
      expect(searchMetaPayload.count).toBe(1);
      expect(searchMetaPayload.papers[0]?.itemKey).toBe(existingPaper.key);

      // 4. Taxonomy reports recursive totalItemCount on parent collections
      const taxonomy = await libraryMutationManager.getLibraryTaxonomy(1);
      const aiTax = taxonomy.collections.find((c) => c.key === "C_AI");
      expect(aiTax?.itemCount).toBe(0);
      expect(aiTax?.totalItemCount).toBe(2);

      // 5. Creating a multi-level missing subcollection chain creates proper nested parentIDs (not a flat top-level folder) and Undo removes both cleanly
      let deepCreateProposal: ApprovalProposal | undefined;
      const deepRes = await executeBuiltinZoteroTool(
        {} as Window,
        {
          id: "hier-create-1",
          name: "assign_collections",
          argumentsJson: "{}",
          parsedArguments: {
            createIfMissing: true,
            assignments: [
              {
                itemKey: existingPaper.key,
                addCollections: [
                  "01 AI & ML Fundamentals / New Paradigm / Self/Weakly Supervised",
                ],
              },
            ],
          },
        },
        {
          pinnedContext: ctx,
          onProposalCreated: (p) => {
            deepCreateProposal = p;
          },
        },
      );
      expect(deepRes.isError).toBeFalsy();
      const deepTarget = deepCreateProposal?.collectionDiffs?.[0]?.addCollections[0];
      expect(deepTarget).toMatchObject({
        isNew: true,
        parentKey: "C_AI",
        name: "Self/Weakly Supervised",
        createChain: ["New Paradigm", "Self/Weakly Supervised"],
      });

      const deepCommitted = await libraryMutationManager.commitProposal(deepCreateProposal!.id, {});
      expect(deepCommitted?.status).toBe("committed");
      expect(env.colsById.size).toBe(colCountBeforeAssign + 2);

      const allColsAfter = Array.from(env.colsById.values());
      const createdMid = allColsAfter.find((c) => c.name === "New Paradigm");
      const createdLeaf = allColsAfter.find((c) => c.name === "Self/Weakly Supervised");
      expect(createdMid?.parentID).toBe(colAi.id);
      expect(createdLeaf?.parentID).toBe(createdMid?.id);
      expect(existingPaper.collections).toContain(createdLeaf!.id);

      // No flat literal "01 AI & ML Fundamentals / ..." top-level collection should exist
      expect(allColsAfter.some((c) => c.name.includes("01 AI & ML Fundamentals /"))).toBe(false);

      // Undo removes both newly created nested collections cleanly
      const deepUndone = await libraryMutationManager.undoProposal(deepCreateProposal!.id);
      expect(deepUndone?.status).toBe("undone");
      expect(env.colsById.size).toBe(colCountBeforeAssign);
      expect(existingPaper.collections).not.toContain(createdLeaf!.id);
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it("pauses for user approval on external MCP & Zotero mutation tools and automatically resumes with real execution results", async () => {
    const origFetch = globalThis.fetch;
    const origResolve = mcpClientManager.resolveQualifiedTool.bind(mcpClientManager);
    const origRequires = mcpClientManager.requiresUserApproval.bind(mcpClientManager);
    const origExecDirect = mcpClientManager.executeToolDirect.bind(mcpClientManager);

    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ results: [], data: [] }), {
        status: 404,
        headers: { "Content-Type": "application/json" },
      })) as typeof fetch;

    try {
      const env = createMockZoteroEnv();
      (globalThis as { Zotero?: unknown }).Zotero = {
        ...env.mockZotero,
        Attachments: {
          canFindPDFForItem: () => false,
        },
      };
      const col = env.createCollection({ key: "C_READ", libraryID: 1, name: "Reading List" });
      const paper = env.createItem({
        key: "P_AUTO_CONT",
        libraryID: 1,
        itemType: "journalArticle",
        fields: { title: "Cosmo", date: "2022" },
      });
      const ctx = makePinnedContext({ libraryID: 1, itemKey: paper.key });

      // Stub a TickTick-like external MCP server using the default "ask" safety policy
      const fakeServer = {
        id: "srv-ticktick",
        name: "TickTick",
        transport: "http" as const,
        enabled: true,
        safetyPolicy: "ask" as const,
        hasAuthToken: false,
        health: "connected" as const,
        tools: [],
      };
      mcpClientManager.resolveQualifiedTool = (qualifiedName: string) => {
        if (qualifiedName === "mcp_ticktick__list_projects") {
          return {
            server: fakeServer,
            tool: {
              name: "list_projects",
              qualifiedName,
              description: "List projects",
              inputSchema: { type: "object", properties: {} },
              readOnlyHint: true,
            },
          };
        }
        if (qualifiedName === "mcp_ticktick__list_tags") {
          return {
            server: fakeServer,
            tool: {
              name: "list_tags",
              qualifiedName,
              description: "List tags",
              inputSchema: { type: "object", properties: {} },
              readOnlyHint: true,
            },
          };
        }
        return null;
      };
      mcpClientManager.requiresUserApproval = () => true;
      mcpClientManager.executeToolDirect = async (_serverId: string, toolName: string) => {
        if (toolName === "list_projects") {
          return {
            text: JSON.stringify([{ id: "p1", name: "Research" }, { id: "p2", name: "Inbox" }]),
            isError: false,
          };
        }
        if (toolName === "list_tags") {
          return {
            text: JSON.stringify([{ name: "reading" }, { name: "paper" }]),
            isError: false,
          };
        }
        return { text: "unknown", isError: true };
      };

      // Simulate host pending approval queue (like sidebarHost.pendingProposalApprovals)
      const waiters = new Map<string, (decided: ApprovalProposal | null) => void>();
      const stagedIds: string[] = [];
      const runtimeOpts = {
        pinnedContext: ctx,
        onProposalCreated: (p: ApprovalProposal) => {
          stagedIds.push(p.id);
        },
        onAwaitProposalApproval: (p: ApprovalProposal) =>
          new Promise<ApprovalProposal | null>((resolve) => {
            waiters.set(p.id, resolve);
          }),
      };

      // 1. Two parallel approval-gated MCP lookups pause until BOTH are approved, then automatically resolve with live outputs
      const parallelPromise = Promise.all([
        executeBuiltinZoteroTool(
          {} as Window,
          { id: "mcp-1", name: "mcp_ticktick__list_projects", argumentsJson: "{}", parsedArguments: {} },
          runtimeOpts,
        ),
        executeBuiltinZoteroTool(
          {} as Window,
          { id: "mcp-2", name: "mcp_ticktick__list_tags", argumentsJson: "{}", parsedArguments: {} },
          runtimeOpts,
        ),
      ]);

      // Wait a microtask so both proposals are staged and awaiting user grant
      await Promise.resolve();
      expect(stagedIds).toHaveLength(2);
      expect(waiters.size).toBe(2);

      for (const propId of stagedIds) {
        const committed = await libraryMutationManager.commitProposal(propId, {});
        expect(committed?.status).toBe("committed");
        waiters.get(propId)?.(committed!);
        waiters.delete(propId);
      }

      const [projRes, tagsRes] = await parallelPromise;
      expect(projRes.isError).toBe(false);
      expect(JSON.parse(projRes.content)).toEqual([
        { id: "p1", name: "Research" },
        { id: "p2", name: "Inbox" },
      ]);
      expect(tagsRes.isError).toBe(false);
      expect(JSON.parse(tagsRes.content)).toEqual([{ name: "reading" }, { name: "paper" }]);

      // 2. Rejecting an approval-gated MCP tool immediately resumes with `rejected_by_user`
      stagedIds.length = 0;
      const rejectPromise = executeBuiltinZoteroTool(
        {} as Window,
        { id: "mcp-3", name: "mcp_ticktick__list_tags", argumentsJson: "{}", parsedArguments: {} },
        runtimeOpts,
      );
      await Promise.resolve();
      const rejectedProp = libraryMutationManager.rejectProposal(stagedIds[0]!);
      waiters.get(stagedIds[0]!)?.(rejectedProp!);
      waiters.delete(stagedIds[0]!);
      const rejectedRes = await rejectPromise;
      expect(JSON.parse(rejectedRes.content)).toMatchObject({ status: "rejected_by_user" });

      // 3. Approving a built-in Zotero import pauses and automatically returns `approved_and_applied` + real `importedPapers` keys
      stagedIds.length = 0;
      const importPromise = executeBuiltinZoteroTool(
        {} as Window,
        {
          id: "imp-await-1",
          name: "propose_import_paper",
          argumentsJson: "{}",
          parsedArguments: {
            papers: [
              {
                title: "MoViD: Multimodal Video Distillation",
                authors: ["Xiaomin Ouyang"],
                year: 2024,
                venue: "CVPR",
                collections: [col.key],
              },
            ],
          },
        },
        runtimeOpts,
      );
      // Let proposeImportPapers finish async duplicate scan
      await new Promise((r) => setTimeout(r, 10));
      expect(stagedIds).toHaveLength(1);
      const committedImport = await libraryMutationManager.commitProposal(stagedIds[0]!, {});
      waiters.get(stagedIds[0]!)?.(committedImport!);
      waiters.delete(stagedIds[0]!);

      const importResult = await importPromise;
      const importPayload = JSON.parse(importResult.content) as {
        status: string;
        appliedCount: number;
        importedPapers: Array<{ title: string; itemKey: string }>;
      };
      expect(importPayload.status).toBe("approved_and_applied");
      expect(importPayload.appliedCount).toBe(1);
      expect(importPayload.importedPapers).toHaveLength(1);
      expect(importPayload.importedPapers[0]?.title).toBe("MoViD: Multimodal Video Distillation");
      expect(importPayload.importedPapers[0]?.itemKey).toBeTruthy();

      // 4. Rejecting a built-in Zotero mutation immediately returns `rejected_by_user` without modifying Zotero
      stagedIds.length = 0;
      const tagRejectPromise = executeBuiltinZoteroTool(
        {} as Window,
        {
          id: "tag-reject-1",
          name: "manage_tags",
          argumentsJson: "{}",
          parsedArguments: {
            changes: [{ itemKey: paper.key, addTags: ["should-not-apply"] }],
          },
        },
        runtimeOpts,
      );
      await new Promise((r) => setTimeout(r, 10));
      const rejectedTagProp = libraryMutationManager.rejectProposal(stagedIds[0]!);
      waiters.get(stagedIds[0]!)?.(rejectedTagProp!);
      waiters.delete(stagedIds[0]!);

      const tagRejectRes = await tagRejectPromise;
      expect(tagRejectRes.wasInteractiveHumanStep).toBe(true);
      expect(JSON.parse(tagRejectRes.content)).toMatchObject({ status: "rejected_by_user" });
      expect(paper.hasTag("should-not-apply")).toBe(false);

      // 5. Partial checklist approval on a built-in Zotero mutation reports exact appliedItemKeys & skippedItemKeys
      const paper2 = env.createItem({
        key: "P_AUTO_CONT_2",
        libraryID: 1,
        itemType: "journalArticle",
        fields: { title: "Second Paper", date: "2023" },
      });
      stagedIds.length = 0;
      const partialTagPromise = executeBuiltinZoteroTool(
        {} as Window,
        {
          id: "tag-partial-1",
          name: "manage_tags",
          argumentsJson: "{}",
          parsedArguments: {
            changes: [
              { itemKey: paper.key, addTags: ["approved-tag"] },
              { itemKey: paper2.key, addTags: ["approved-tag"] },
            ],
          },
        },
        runtimeOpts,
      );
      await new Promise((r) => setTimeout(r, 10));
      const stagedPartial = libraryMutationManager.getLatestProposal(stagedIds[0]!);
      const firstItemId = stagedPartial?.tagDiffs?.[0]?.id;
      expect(firstItemId).toBeTruthy();
      const partialCommitted = await libraryMutationManager.commitProposal(stagedIds[0]!, {
        selectedItemIds: [firstItemId!],
      });
      waiters.get(stagedIds[0]!)?.(partialCommitted!);
      waiters.delete(stagedIds[0]!);

      const partialRes = await partialTagPromise;
      expect(partialRes.wasInteractiveHumanStep).toBe(true);
      expect(JSON.parse(partialRes.content)).toMatchObject({
        status: "approved_and_applied",
        appliedCount: 1,
        appliedItemKeys: [paper.key],
        skippedItemKeys: [paper2.key],
      });
      expect(paper.hasTag("approved-tag")).toBe(true);
      expect(paper2.hasTag("approved-tag")).toBe(false);
    } finally {
      mcpClientManager.resolveQualifiedTool = origResolve;
      mcpClientManager.requiresUserApproval = origRequires;
      mcpClientManager.executeToolDirect = origExecDirect;
      globalThis.fetch = origFetch;
    }
  });

  it("categorizes agent and external MCP permissions into Read vs. Write and enforces independent approval choices", async () => {
    // 1. Category classification & state helpers
    expect(AGENT_READ_OPERATIONS).toEqual(["read_library", "web_lookup"]);
    expect(AGENT_WRITE_OPERATIONS).toHaveLength(7);
    expect(getAgentOperationCategory("read_library")).toBe("read");
    expect(getAgentOperationCategory("web_lookup")).toBe("read");
    expect(getAgentOperationCategory("manage_tags")).toBe("write");
    expect(getBuiltinReadOperationForTool("get_active_paper_metadata")).toBe("read_library");
    expect(getBuiltinReadOperationForTool("read_paper_pages")).toBe("read_library");
    expect(getBuiltinReadOperationForTool("web_search")).toBe("web_lookup");
    expect(getBuiltinReadOperationForTool("fetch_web_url")).toBe("web_lookup");
    expect(getBuiltinReadOperationForTool("manage_tags")).toBeNull();
    expect(getBuiltinReadOperationForTool("ask_user_questions")).toBeNull();

    // Independent category states: default is Read=auto, Write=ask
    expect(getCategoryApprovalState(DEFAULT_AGENT_APPROVAL_POLICY, "read")).toBe("auto");
    expect(getCategoryApprovalState(DEFAULT_AGENT_APPROVAL_POLICY, "write")).toBe("ask");

    // Flipping Read to "ask" leaves Write untouched; flipping Write to "auto" leaves Read untouched
    const askReadOnly = setCategoryApprovalMode(DEFAULT_AGENT_APPROVAL_POLICY, "read", "ask");
    expect(getCategoryApprovalState(askReadOnly, "read")).toBe("ask");
    expect(getCategoryApprovalState(askReadOnly, "write")).toBe("ask");

    const askReadAutoWrite = createCategoryAgentApprovalPolicy("ask", "auto");
    expect(getCategoryApprovalState(askReadAutoWrite, "read")).toBe("ask");
    expect(getCategoryApprovalState(askReadAutoWrite, "write")).toBe("auto");

    // Mixed state when individual operations differ within a category
    const mixedPolicy = {
      ...DEFAULT_AGENT_APPROVAL_POLICY,
      read_library: "ask" as const,
      manage_tags: "auto" as const,
    };
    expect(getCategoryApprovalState(mixedPolicy, "read")).toBe("mixed");
    expect(getCategoryApprovalState(mixedPolicy, "write")).toBe("mixed");

    // 2. External MCP Read × Write 4-way policy matrix
    expect(composeMcpSafetyPolicy("ask", "ask")).toBe("ask");
    expect(composeMcpSafetyPolicy("auto", "ask")).toBe("auto-read");
    expect(composeMcpSafetyPolicy("ask", "auto")).toBe("auto-write");
    expect(composeMcpSafetyPolicy("auto", "auto")).toBe("trusted");

    expect(decomposeMcpSafetyPolicy("ask")).toEqual({ read: "ask", write: "ask" });
    expect(decomposeMcpSafetyPolicy("auto-read")).toEqual({ read: "auto", write: "ask" });
    expect(decomposeMcpSafetyPolicy("auto-write")).toEqual({ read: "ask", write: "auto" });
    expect(decomposeMcpSafetyPolicy("trusted")).toEqual({ read: "auto", write: "auto" });

    expect(doesMcpToolRequireApproval("ask", true)).toBe(true);
    expect(doesMcpToolRequireApproval("ask", false)).toBe(true);
    expect(doesMcpToolRequireApproval("auto-read", true)).toBe(false);
    expect(doesMcpToolRequireApproval("auto-read", false)).toBe(true);
    expect(doesMcpToolRequireApproval("auto-write", true)).toBe(true);
    expect(doesMcpToolRequireApproval("auto-write", false)).toBe(false);
    expect(doesMcpToolRequireApproval("trusted", true)).toBe(false);
    expect(doesMcpToolRequireApproval("trusted", false)).toBe(false);

    // 3. End-to-end runtime enforcement when Read is set to "ask"
    const env = createMockZoteroEnv();
    (globalThis as { Zotero?: unknown }).Zotero = env.mockZotero;
    const paper = env.createItem({
      key: "P_READ_GATE",
      libraryID: 1,
      itemType: "journalArticle",
      fields: { title: "Read Permission Verification Paper", date: "2026" },
    });
    const ctx = makePinnedContext({
      itemKey: paper.key,
      libraryID: 1,
      title: "Read Permission Verification Paper",
    });

    // A) Without interactive awaiter, read_library="ask" stages a `read_tool_call` proposal without reading
    const stagedProposals: ApprovalProposal[] = [];
    const pendingRes = await executeBuiltinZoteroTool(
      {} as Window,
      {
        id: "read-pending-1",
        name: "get_active_paper_metadata",
        argumentsJson: "{}",
        parsedArguments: { itemKey: paper.key },
      },
      {
        pinnedContext: ctx,
        agentApprovalPolicy: createCategoryAgentApprovalPolicy("ask", "ask"),
        onProposalCreated: (p) => stagedProposals.push(p),
      },
    );
    expect(stagedProposals).toHaveLength(1);
    expect(stagedProposals[0]?.kind).toBe("read_tool_call");
    expect(stagedProposals[0]?.readToolCall?.operation).toBe("read_library");
    expect(stagedProposals[0]?.readToolCall?.toolName).toBe("get_active_paper_metadata");
    expect(JSON.parse(pendingRes.content)).toMatchObject({
      status: "pending_user_approval",
      category: "read",
      operation: "read_library",
      toolName: "get_active_paper_metadata",
    });

    // B) With interactive approval, approving executes the read tool, attaches resultPreview, and continues
    const liveProposals: ApprovalProposal[] = [];
    const waiters = new Map<string, (decided: ApprovalProposal | null) => void>();
    const approvePromise = executeBuiltinZoteroTool(
      {} as Window,
      {
        id: "read-approve-1",
        name: "get_active_paper_metadata",
        argumentsJson: JSON.stringify({ itemKey: paper.key }),
        parsedArguments: { itemKey: paper.key },
      },
      {
        pinnedContext: ctx,
        agentApprovalPolicy: createCategoryAgentApprovalPolicy("ask", "ask"),
        onProposalCreated: (p) => liveProposals.push(p),
        onAwaitProposalApproval: (p) =>
          new Promise<ApprovalProposal | null>((resolve) => {
            waiters.set(p.id, resolve);
          }),
      },
    );
    await new Promise((r) => setTimeout(r, 10));
    const readPropId = liveProposals[0]?.id;
    expect(readPropId).toBeTruthy();
    const committedRead = await libraryMutationManager.commitProposal(readPropId!, {
      libraryID: 1,
    });
    expect(committedRead?.status).toBe("committed");
    waiters.get(readPropId!)?.(committedRead!);
    waiters.delete(readPropId!);

    const approvedReadRes = await approvePromise;
    expect(approvedReadRes.wasInteractiveHumanStep).toBe(true);
    expect(approvedReadRes.isError).toBeFalsy();
    expect(JSON.parse(approvedReadRes.content)).toMatchObject({
      itemKey: paper.key,
      title: "Read Permission Verification Paper",
    });
    const lastUpdatedReadProp = liveProposals[liveProposals.length - 1];
    expect(lastUpdatedReadProp?.status).toBe("committed");
    expect(lastUpdatedReadProp?.readToolCall?.resultPreview).toContain(
      "Read Permission Verification Paper",
    );

    // C) Rejecting a read_tool_call returns rejected_by_user without executing the read
    const rejectedProposals: ApprovalProposal[] = [];
    const rejectPromise = executeBuiltinZoteroTool(
      {} as Window,
      {
        id: "read-reject-1",
        name: "get_active_paper_metadata",
        argumentsJson: "{}",
        parsedArguments: { itemKey: paper.key },
      },
      {
        pinnedContext: ctx,
        agentApprovalPolicy: createCategoryAgentApprovalPolicy("ask", "ask"),
        onProposalCreated: (p) => rejectedProposals.push(p),
        onAwaitProposalApproval: (p) =>
          new Promise<ApprovalProposal | null>((resolve) => {
            waiters.set(p.id, resolve);
          }),
      },
    );
    await new Promise((r) => setTimeout(r, 10));
    const rejPropId = rejectedProposals[0]?.id;
    const rejectedRead = libraryMutationManager.rejectProposal(rejPropId!);
    waiters.get(rejPropId!)?.(rejectedRead!);
    waiters.delete(rejPropId!);

    const rejectedReadRes = await rejectPromise;
    expect(rejectedReadRes.wasInteractiveHumanStep).toBe(true);
    expect(JSON.parse(rejectedReadRes.content)).toMatchObject({
      status: "rejected_by_user",
      category: "read",
      operation: "read_library",
    });

    // D) With Read="auto" and Write="ask", reading runs directly without any Approval Card
    const autoReadProposals: ApprovalProposal[] = [];
    const directReadRes = await executeBuiltinZoteroTool(
      {} as Window,
      {
        id: "read-auto-1",
        name: "get_active_paper_metadata",
        argumentsJson: "{}",
        parsedArguments: { itemKey: paper.key },
      },
      {
        pinnedContext: ctx,
        agentApprovalPolicy: createCategoryAgentApprovalPolicy("auto", "ask"),
        onProposalCreated: (p) => autoReadProposals.push(p),
      },
    );
    expect(autoReadProposals).toHaveLength(0);
    expect(JSON.parse(directReadRes.content)).toMatchObject({
      itemKey: paper.key,
      title: "Read Permission Verification Paper",
    });
  });
});
