// MongoDB read by _id: the paging protocol over a small in-memory stand-in for a collection (the real driver is checked against a real mongod
// by hand). What matters here is what is asked of the collection: sorted by _id, past the last key, no further than the key at the start.

import { describe, it, expect } from "vitest";
import { idToWire, readMongoByKey } from "../../../lib/database/adapters/mongoKeyset";
import type { TableMeta } from "../../../lib/database/types";

type Doc = Record<string, unknown> & { _id: number | string };

type Filter = Record<string, unknown>;

/** Just enough of a collection: $and, $gt/$gte/$lte on a field, $exists; sort on _id; limit. */
function fakeCollection(docs: Doc[]) {
  const calls: { filter: Filter; sort?: Record<string, number>; limit?: number }[] = [];
  const matches = (doc: Doc, filter: Filter): boolean =>
    Object.entries(filter).every(([key, condition]) => {
      if (key === "$and") return (condition as Filter[]).every((f) => matches(doc, f));
      const value = doc[key];
      if (condition && typeof condition === "object" && !(condition instanceof Date)) {
        const c = condition as Record<string, unknown>;
        if ("$exists" in c) return (value !== undefined) === c.$exists;
        if ("$gt" in c && !((value as number | string) > (c.$gt as number | string))) return false;
        if ("$gte" in c && !((value as number | string) >= (c.$gte as number | string))) return false;
        if ("$lte" in c && !((value as number | string) <= (c.$lte as number | string))) return false;
        return true;
      }
      return value === condition;
    });
  const run = (filter: Filter, sort?: Record<string, number>) => {
    const found = docs.filter((d) => matches(d, filter));
    if (sort?._id) found.sort((a, b) => (a._id < b._id ? -sort._id : a._id > b._id ? sort._id : 0));
    return found;
  };
  const collection = {
    async findOne(filter: Filter, options?: { sort?: Record<string, number> }) {
      calls.push({ filter, sort: options?.sort, limit: 1 });
      return run(filter, options?.sort)[0] ?? null;
    },
    find(filter: Filter) {
      const entry: { filter: Filter; sort?: Record<string, number>; limit?: number } = { filter };
      calls.push(entry);
      let sort: Record<string, number> | undefined;
      let limit = Infinity;
      const cursor = {
        sort(s: Record<string, number>) {
          sort = s;
          entry.sort = s;
          return cursor;
        },
        limit(n: number) {
          limit = n;
          entry.limit = n;
          return cursor;
        },
        async toArray() {
          return run(filter, sort).slice(0, limit);
        },
      };
      return cursor;
    },
  };
  return { collection, calls, docs };
}

const meta: TableMeta = { ref: { engine: "mongodb", kind: "collection", name: "c" }, columns: [{ name: "_id", type: "mixed" }, { name: "n", type: "mixed" }], rowCountEstimate: null };
const clean = (r: Record<string, unknown>) => ({ ...r, _id: String(r._id) });
const docsOf = (n: number): Doc[] => Array.from({ length: n }, (_, i) => ({ _id: i + 1, n: i + 1, stamp: 1000 + (i + 1) * 10 }));

async function readAll(collection: unknown, options: Parameters<typeof readMongoByKey>[0]["options"], limit: number, between?: (page: number) => void) {
  const records: Record<string, unknown>[] = [];
  let after: (string | number)[] | undefined;
  let upTo: (string | number)[] | undefined;
  for (let page = 1; ; page++) {
    const result = await readMongoByKey({ collection, meta, options: { ...options, keyset: { ...(options?.keyset ?? {}), ...(after ? { after } : {}), ...(upTo ? { upTo } : {}) } }, limit, clean });
    if (!result) throw new Error("expected a keyed read");
    records.push(...result.records);
    upTo = result.paging?.upTo ?? upTo;
    if (!result.paging?.nextAfter) break;
    after = result.paging.nextAfter;
    between?.(page);
  }
  return records;
}

describe("readMongoByKey", () => {
  it("does nothing unless asked for a key-ordered or incremental read", async () => {
    const { collection } = fakeCollection(docsOf(5));
    expect(await readMongoByKey({ collection, meta, options: { limit: 10 }, limit: 10, clean })).toBeNull();
  });

  it("reads every document once, in _id order, a page after the last _id and no further than the highest at the start", async () => {
    const { collection, calls } = fakeCollection(docsOf(25));
    const records = await readAll(collection, { keyset: {} }, 10);
    expect(records.map((r) => Number(r._id))).toEqual(Array.from({ length: 25 }, (_, i) => i + 1));
    const pages = calls.filter((c) => c.sort?._id === 1 && c.limit === 10).map((c) => c.filter);
    expect(pages[0]).toEqual({ $and: [{ _id: { $lte: 25 } }] });
    expect(pages[1]).toEqual({ $and: [{ _id: { $gt: 10 } }, { _id: { $lte: 25 } }] });
  });

  it("is not shifted by a document deleted ahead of the reading, and ignores one added after it began", async () => {
    const fake = fakeCollection(docsOf(30));
    const records = await readAll(fake.collection, { keyset: {} }, 10, (page) => {
      if (page !== 1) return;
      fake.docs.splice(fake.docs.findIndex((d) => d._id === 5), 1); // already read
      fake.docs.splice(fake.docs.findIndex((d) => d._id === 15), 1); // not yet read
      fake.docs.push({ _id: 500, n: 500 }); // added after the start
    });
    const ids = records.map((r) => Number(r._id));
    expect(new Set(ids).size).toBe(ids.length);
    expect(Array.from({ length: 30 }, (_, i) => i + 1).filter((id) => !ids.includes(id))).toEqual([15]);
    expect(ids).not.toContain(500);
  });

  it("reads only documents from a position on, and says when nothing is there", async () => {
    const { collection } = fakeCollection(docsOf(20)); // stamp 1010 … 1200
    const tail = await readAll(collection, { keyset: {}, incremental: { column: "stamp", since: 1180 } }, 5);
    expect(tail.map((r) => Number(r._id))).toEqual([18, 19, 20]);
    const none = await readMongoByKey({ collection, meta, options: { keyset: {}, incremental: { column: "stamp", since: 5000 } }, limit: 5, clean });
    expect(none?.records).toEqual([]);
    expect(none?.paging).toEqual({ consistency: "key", keyColumns: ["_id"], nextAfter: null, upTo: null });
  });

  it("refuses a key other than _id and a field no document has", async () => {
    const { collection } = fakeCollection(docsOf(5));
    await expect(readMongoByKey({ collection, meta, options: { keyset: { columns: ["n"] } }, limit: 5, clean })).rejects.toThrow(/read in order by _id/);
    await expect(readMongoByKey({ collection, meta, options: { keyset: {}, incremental: { column: "nope" } }, limit: 5, clean })).rejects.toThrow(/no field “nope”/);
  });
});

describe("idToWire", () => {
  it("sends an ObjectId as its hex text, a date as ISO text, numbers and text as they are, and refuses the rest", () => {
    expect(idToWire({ toHexString: () => "64b8f0c2a1b2c3d4e5f60718" })).toBe("64b8f0c2a1b2c3d4e5f60718");
    expect(idToWire(new Date("2026-03-01T10:00:00.000Z"))).toBe("2026-03-01T10:00:00.000Z");
    expect(idToWire(7)).toBe(7);
    expect(idToWire("abc")).toBe("abc");
    for (const bad of [null, undefined, Number.NaN, new Date("x"), { a: 1 }]) expect(idToWire(bad)).toBeNull();
  });
});
