import { describe, it, expect, vi } from "vitest";
import { PageCache } from "../../../components/studio/grid/pageCache";
import type { CellValue, GridDataSource, GridPage } from "../../../components/studio/grid/types";

function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function makeImmediateSource(totalRows = 1000) {
  const calls: { offset: number; limit: number }[] = [];
  const source: GridDataSource = {
    id: "test",
    totalRows,
    columns: [{ key: "a", label: "a" }],
    async getPage(offset, limit): Promise<GridPage> {
      calls.push({ offset, limit });
      const end = Math.min(offset + limit, totalRows);
      const rows: CellValue[][] = [];
      for (let i = offset; i < end; i++) rows.push([i]);
      return { offset, rows };
    },
    sort: () => undefined,
    filter: () => undefined,
  };
  return { source, calls };
}

async function flush(times = 3) {
  for (let i = 0; i < times; i++) await Promise.resolve();
}

describe("PageCache", () => {
  it("fetches every page overlapping [startRow, endRow) plus overscan on both sides", async () => {
    const { source, calls } = makeImmediateSource();
    const cache = new PageCache(source, { pageSize: 100, overscanPages: 1 });
    cache.ensureRange(250, 350);
    await flush();
    expect(calls.map((c) => c.offset)).toEqual([100, 200, 300, 400]);
  });

  it("does not refetch a page that's already cached", async () => {
    const { source, calls } = makeImmediateSource();
    const cache = new PageCache(source, { pageSize: 100, overscanPages: 0 });
    cache.ensureRange(0, 50);
    await flush();
    expect(calls.length).toBe(1);
    cache.ensureRange(0, 50);
    await flush();
    expect(calls.length).toBe(1);
  });

  it("dedupes an in-flight request instead of issuing a second one", async () => {
    const pending = deferred<GridPage>();
    const calls: number[] = [];
    const source: GridDataSource = {
      id: "test",
      totalRows: 1000,
      columns: [{ key: "a", label: "a" }],
      getPage: async (offset) => {
        calls.push(offset);
        return pending.promise;
      },
      sort: () => undefined,
      filter: () => undefined,
    };
    const cache = new PageCache(source, { pageSize: 100, overscanPages: 0 });
    cache.ensureRange(0, 50);
    cache.ensureRange(0, 50);
    cache.ensureRange(10, 40);
    expect(calls).toEqual([0]);
    pending.resolve({ offset: 0, rows: [[1]] });
    await flush();
  });

  it("populates rows keyed by absolute row index once a page resolves", async () => {
    const { source } = makeImmediateSource();
    const cache = new PageCache(source, { pageSize: 100, overscanPages: 0 });
    cache.ensureRange(0, 10);
    await flush();
    const snapshot = cache.getSnapshot();
    expect(snapshot.rows.get(0)).toEqual([0]);
    expect(snapshot.rows.get(99)).toEqual([99]);
    expect(snapshot.rows.get(100)).toBeUndefined();
  });

  it("returns the same snapshot reference across calls when nothing changed", async () => {
    const { source } = makeImmediateSource();
    const cache = new PageCache(source, { pageSize: 100, overscanPages: 0 });
    cache.ensureRange(0, 10);
    await flush();
    const a = cache.getSnapshot();
    const b = cache.getSnapshot();
    expect(a).toBe(b);
  });

  it("evicts the least-recently-touched page once maxPages is exceeded", async () => {
    const { source } = makeImmediateSource(10_000);
    const cache = new PageCache(source, { pageSize: 100, overscanPages: 0, maxPages: 2 });
    cache.ensureRange(0, 10); // page 0
    await flush();
    cache.ensureRange(100, 110); // page 1
    await flush();
    cache.ensureRange(200, 210); // page 2 -> evicts page 0 (least recently touched)
    await flush();
    const snapshot = cache.getSnapshot();
    expect(snapshot.rows.has(0)).toBe(false);
    expect(snapshot.rows.has(100)).toBe(true);
    expect(snapshot.rows.has(200)).toBe(true);
  });

  it("touching an already-cached page bumps it to most-recently-used, protecting it from eviction", async () => {
    const { source } = makeImmediateSource(10_000);
    const cache = new PageCache(source, { pageSize: 100, overscanPages: 0, maxPages: 2 });
    cache.ensureRange(0, 10); // page 0
    await flush();
    cache.ensureRange(100, 110); // page 1
    await flush();
    cache.ensureRange(0, 10); // re-touch page 0 -> now MRU, page 1 is LRU
    await flush();
    cache.ensureRange(200, 210); // page 2 -> should evict page 1, not page 0
    await flush();
    const snapshot = cache.getSnapshot();
    expect(snapshot.rows.has(0)).toBe(true);
    expect(snapshot.rows.has(100)).toBe(false);
    expect(snapshot.rows.has(200)).toBe(true);
  });

  it("aborts an in-flight fetch once its page drifts well outside the new range", async () => {
    const controllers: AbortSignal[] = [];
    const source: GridDataSource = {
      id: "test",
      totalRows: 100_000,
      columns: [{ key: "a", label: "a" }],
      getPage: (offset, _limit, signal) => {
        if (signal) controllers.push(signal);
        return new Promise(() => {}); // never resolves
      },
      sort: () => undefined,
      filter: () => undefined,
    };
    const cache = new PageCache(source, { pageSize: 100, overscanPages: 1 });
    cache.ensureRange(0, 10); // starts fetching page 0 (and overscan neighbours)
    expect(controllers[0]?.aborted).toBe(false);
    cache.ensureRange(50_000, 50_010); // far away -> old in-flight pages should be aborted
    expect(controllers[0]?.aborted).toBe(true);
  });

  it("records a fetch failure in errorPages instead of throwing", async () => {
    const source: GridDataSource = {
      id: "test",
      totalRows: 1000,
      columns: [{ key: "a", label: "a" }],
      getPage: async () => {
        throw new Error("boom");
      },
      sort: () => undefined,
      filter: () => undefined,
    };
    const cache = new PageCache(source, { pageSize: 100 });
    const onChange = vi.fn();
    cache.subscribe(onChange);
    cache.ensureRange(0, 10);
    await flush();
    expect(cache.getSnapshot().errorPages.get(0)).toBe("boom");
    expect(onChange).toHaveBeenCalled();
  });

  it("destroy() aborts all in-flight fetches and stops notifying listeners", async () => {
    let sawSignal: AbortSignal | undefined;
    const source: GridDataSource = {
      id: "test",
      totalRows: 1000,
      columns: [{ key: "a", label: "a" }],
      getPage: (_offset, _limit, signal) => {
        sawSignal = signal;
        return new Promise(() => {});
      },
      sort: () => undefined,
      filter: () => undefined,
    };
    const cache = new PageCache(source, { pageSize: 100, overscanPages: 0 });
    const listener = vi.fn();
    cache.subscribe(listener);
    cache.ensureRange(0, 10);
    expect(listener).toHaveBeenCalledTimes(1); // fired once, to reflect the new loading state
    cache.destroy();
    expect(sawSignal?.aborted).toBe(true);
    cache.ensureRange(0, 10); // no-op after destroy — no further notifications
    await flush();
    expect(listener).toHaveBeenCalledTimes(1);
  });
});
