import { describe, expect, it, vi } from "vitest";
import { Addon } from "../../src/addon";
import { createEmptySemanticIndex } from "../../src/core/semanticIndex";
import type { SidebarHost } from "../../src/host/sidebarHost";
import { executeComputeRequest } from "../../src/worker/computeWorker";

describe("Addon restartless lifecycle state & compute worker (NFR-1 & NFR-2)", () => {
  it("guards against duplicate window initialization and runs all cleanups + sidebarHost.destroy on unload", () => {
    const addon = new Addon();
    const fakeWindow = {} as Window;
    const cleanupA = vi.fn();
    const cleanupB = vi.fn();
    const destroyHost = vi.fn();

    expect(addon.markWindowLoaded(fakeWindow)).toBe(true);
    expect(addon.markWindowLoaded(fakeWindow)).toBe(false);

    addon.data.sidebarHosts.set(fakeWindow, { destroy: destroyHost } as unknown as SidebarHost);
    addon.registerWindowCleanup(fakeWindow, cleanupA);
    addon.registerWindowCleanup(fakeWindow, cleanupB);
    addon.runWindowCleanups(fakeWindow);

    expect(destroyHost).toHaveBeenCalledTimes(1);
    expect(cleanupA).toHaveBeenCalledTimes(1);
    expect(cleanupB).toHaveBeenCalledTimes(1);
    expect(addon.data.sidebarHosts.has(fakeWindow)).toBe(false);
    expect(addon.data.loadedWindows.has(fakeWindow)).toBe(false);
    expect(addon.data.windowCleanups.has(fakeWindow)).toBe(false);
  });

  it("executes Tier 2 PDF chunking and semantic vector search cleanly via the compute worker engine", () => {
    const chunks = executeComputeRequest({
      id: "w-chunk",
      op: "chunkPdfPages",
      pages: [{ pageNumber: 1, text: "Transformer attention mechanism for neural machine translation." }],
    }) as Array<{ pageNumber: number; text: string }>;
    expect(chunks.length).toBe(1);
    expect(chunks[0]?.pageNumber).toBe(1);

    const index = createEmptySemanticIndex();
    index.dimensions = 2;
    index.chunks["P1:t1"] = {
      id: "P1:t1",
      itemKey: "P1",
      tier: "tier1",
      paperTitle: "Attention Is All You Need",
      authorsSummary: "Vaswani et al.",
      tags: ["transformer"],
      collectionKeys: [],
      text: "Scaled dot-product attention for sequence transduction.",
      contentHash: "h1",
      vector: [1, 0],
      updatedAt: 1000,
    };

    const hits = executeComputeRequest({
      id: "w-search",
      op: "searchSemanticIndex",
      index,
      query: "scaled attention",
      queryVector: [1, 0],
      options: { limit: 5 },
    }) as Array<{ itemKey: string }>;

    expect(hits).toHaveLength(1);
    expect(hits[0]?.itemKey).toBe("P1");
  });
});
