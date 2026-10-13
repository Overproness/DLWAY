// Opt-in: the REAL MongoDB adapter (the `mongodb` driver) against a REAL mongod, with writes between pages — and the ObjectId text that reads like a
// number, which collapsed distinct ids until it was checked against a real server.
//
// Skipped unless DLWAY_LIVE_MONGO_URL is set, for example
//   DLWAY_LIVE_MONGO_URL=mongodb://127.0.0.1:27017 npx vitest run __tests__/live
// The test DROPS and re-creates a database named "dlway_live" on that server — point it at a throwaway one.

import { describe, it, expect, beforeAll, afterAll } from "vitest";

const URL_ENV = process.env.DLWAY_LIVE_MONGO_URL;

describe.skipIf(!URL_ENV)("MongoDB, for real: _id-ordered and incremental reads", () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let admin: any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let db: any;
  const target = new URL(URL_ENV ?? "mongodb://127.0.0.1:27017");
  const connection = {
    id: "live-mongo",
    userId: "u",
    name: "live",
    engine: "mongodb" as const,
    adminMode: false,
    config: { host: target.hostname, port: Number(target.port || 27017), database: "dlway_live" },
    secrets: { connectionString: `${URL_ENV}/dlway_live` },
    createdAt: "",
    updatedAt: "",
  };
  const ctx = { connection } as never;
  const ref = (name: string) => ({ engine: "mongodb" as const, kind: "collection" as const, database: "dlway_live", schema: "dlway_live", name });
  /** A 24-hex-digit ObjectId that sorts by i. Some of these read as exponent notation ("...e10"), as real ObjectIds occasionally do. */
  const oid = (ObjectId: new (hex: string) => unknown, i: number) => new ObjectId("65000000" + i.toString(16).padStart(16, "0"));

  beforeAll(async () => {
    const { MongoClient, ObjectId } = await import("mongodb");
    admin = new MongoClient(URL_ENV!);
    await admin.connect();
    db = admin.db("dlway_live");
    await db.dropDatabase();
    const base = Date.parse("2026-01-01T00:00:00.000Z");
    await db.collection("orders").insertMany(Array.from({ length: 12_000 }, (_, i) => ({ _id: oid(ObjectId, i), n: i + 1, updated: new Date(base + (i + 1) * 60_000), name: `n${i + 1}` })));
    await db.collection("numbered").insertMany(Array.from({ length: 300 }, (_, i) => ({ _id: i + 1, label: `l${i + 1}` })));
    await db.collection("named").insertMany(Array.from({ length: 120 }, (_, i) => ({ _id: `key-${String(i + 1).padStart(4, "0")}`, v: i + 1 })));
  });

  afterAll(async () => {
    await db?.dropDatabase().catch(() => {});
    await admin?.close();
    const { evictPool } = await import("@/lib/database/pool");
    await evictPool("live-mongo");
  });

  const adapter = async () => (await import("@/lib/database/adapters")).getDatabaseAdapter("mongodb");

  async function readAll(collection: string, options: { incremental?: { column: string; since?: string | number }; keyColumns?: string[]; limit?: number; between?: (page: number) => Promise<void> } = {}) {
    const a = await adapter();
    const records: Record<string, unknown>[] = [];
    let after: (string | number)[] | undefined;
    let upTo: (string | number)[] | undefined;
    for (let page = 1; ; page++) {
      const result = await a.queryBatch(ctx, ref(collection), {
        limit: options.limit ?? 5000,
        keyset: { ...(options.keyColumns ? { columns: options.keyColumns } : {}), ...(after ? { after } : {}), ...(upTo ? { upTo } : {}) },
        ...(options.incremental ? { incremental: options.incremental } : {}),
      });
      records.push(...result.records);
      expect(result.paging?.consistency).toBe("key");
      upTo = result.paging?.upTo ?? upTo;
      if (!result.paging?.nextAfter) break;
      after = result.paging.nextAfter;
      await options.between?.(page);
    }
    return records;
  }

  it("connects and lists the collections", async () => {
    const a = await adapter();
    expect((await a.test(ctx)).ok).toBe(true);
    const names = (await a.listSchemas(ctx)).schemas.filter((s) => s.name === "dlway_live").flatMap((s) => s.tables.map((t) => t.ref.name));
    expect(names).toEqual(expect.arrayContaining(["orders", "numbered", "named"]));
  });

  it("reads 12,000 documents by _id (an ObjectId), each exactly once and in order, none lost to an id that reads like a number", async () => {
    const records = await readAll("orders");
    const ids = records.map((r) => String(r._id));
    expect(ids).toHaveLength(12_000);
    expect(new Set(ids).size).toBe(12_000);
    expect(ids).toEqual([...ids].sort());
    expect(records.map((r) => Number(r.n))).toEqual(Array.from({ length: 12_000 }, (_, i) => i + 1));
  });

  it("is not thrown off by writes between pages", async () => {
    const { ObjectId } = await import("mongodb");
    const base = Date.parse("2026-01-01T00:00:00.000Z");
    const records = await readAll("orders", {
      between: async (page) => {
        if (page !== 1) return;
        await db.collection("orders").deleteMany({ n: { $in: [100, 6000] } });
        await db.collection("orders").insertOne({ _id: oid(ObjectId, 50_000), n: 99_999, updated: new Date("2027-01-01"), name: "late" });
      },
    });
    const ns = new Set(records.map((r) => Number(r.n)));
    expect(records).toHaveLength(ns.size);
    expect(Array.from({ length: 12_000 }, (_, i) => i + 1).filter((n) => !ns.has(n))).toEqual([6000]);
    expect(ns.has(99_999)).toBe(false);
    await db.collection("orders").deleteOne({ n: 99_999 });
    await db.collection("orders").insertMany([100, 6000].map((n) => ({ _id: oid(ObjectId, n - 1), n, updated: new Date(base + n * 60_000), name: `n${n}` })));
  });

  it("reads numeric and text _ids in order too", async () => {
    expect((await readAll("numbered", { limit: 50 })).map((r) => Number(r._id))).toEqual(Array.from({ length: 300 }, (_, i) => i + 1));
    expect((await readAll("named", { limit: 25 })).map((r) => String(r._id))).toEqual(Array.from({ length: 120 }, (_, i) => `key-${String(i + 1).padStart(4, "0")}`));
  });

  it("reads only documents from a position on, by a date field that travels as ISO text", async () => {
    const all = await readAll("orders", { incremental: { column: "updated" } });
    expect(all).toHaveLength(12_000);
    const stamp = String(all.find((r) => Number(r.n) === 11_990)!.updated);
    expect(stamp).toMatch(/^2026-01-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/);
    const tail = await readAll("orders", { incremental: { column: "updated", since: stamp } });
    expect(tail.map((r) => Number(r.n)).sort((x, y) => x - y)).toEqual(Array.from({ length: 11 }, (_, i) => 11_990 + i));
  });

  it("refuses another key column, and a field no document has", async () => {
    await expect(readAll("orders", { keyColumns: ["n"] })).rejects.toThrow(/read in order by _id/);
    await expect(readAll("orders", { incremental: { column: "nope" } })).rejects.toThrow(/no field “nope”/);
  });
});
