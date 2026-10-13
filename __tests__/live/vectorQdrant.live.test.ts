// Opt-in: the REAL vector adapter against a REAL Qdrant server, over its REST API — listing collections, describing one, reading it a page at a time by offset, counting, the API key, and
// what happens to the shapes Qdrant allows that the adapter flattens (booleans, nested payloads, named vectors).
//
// Skipped unless DLWAY_LIVE_QDRANT_URL is set, for example (the key is optional; set it when the server was started with one):
//   DLWAY_LIVE_QDRANT_URL=http://127.0.0.1:6333 DLWAY_LIVE_QDRANT_KEY=secret npx vitest run __tests__/live/vectorQdrant.live.test.ts
// The test creates, fills and DROPS collections named dlway_live_* on that server — point it at a throwaway one.

import { describe, it, expect, beforeAll, afterAll } from "vitest";

const URL_ENV = process.env.DLWAY_LIVE_QDRANT_URL?.replace(/\/+$/, "");
const KEY = process.env.DLWAY_LIVE_QDRANT_KEY;

describe.skipIf(!URL_ENV)("Qdrant, for real: the vector adapter", { timeout: 120_000 }, () => {
  const connection = (key: string | undefined) =>
    ({
      connection: {
        id: "live-qdrant",
        userId: "u",
        name: "live",
        engine: "vector",
        adminMode: false,
        config: { baseUrl: URL_ENV, vectorProvider: "qdrant" },
        secrets: key ? { token: key } : {},
        createdAt: "",
        updatedAt: "",
      },
    }) as never;
  const ctx = connection(KEY);
  const ref = (name: string) => ({ engine: "vector" as const, kind: "collection" as const, name });
  const adapter = async () => (await import("@/lib/database/adapters")).getDatabaseAdapter("vector");
  const headers = { "Content-Type": "application/json", ...(KEY ? { "api-key": KEY } : {}) };
  const api = async (path: string, method: string, body?: unknown) => {
    const res = await fetch(`${URL_ENV}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    if (!res.ok) throw new Error(`${method} ${path} -> ${res.status} ${await res.text()}`);
    return res.json();
  };
  const POINTS = 2300;

  beforeAll(async () => {
    for (const name of ["dlway_live_docs", "dlway_live_named"]) await fetch(`${URL_ENV}/collections/${name}`, { method: "DELETE", headers });
    await api("/collections/dlway_live_docs", "PUT", { vectors: { size: 4, distance: "Cosine" } });
    for (let start = 1; start <= POINTS; start += 500) {
      const points = Array.from({ length: Math.min(500, POINTS - start + 1) }, (_, i) => {
        const n = start + i;
        return { id: n, vector: [n % 7, n % 11, n % 13, 1], payload: { title: `doc ${n}`, n, tag: n % 2 === 0 ? "even" : "odd", flag: n % 3 === 0, nested: { a: n }, tags: ["x", `t${n % 5}`] } };
      });
      await api("/collections/dlway_live_docs/points?wait=true", "PUT", { points });
    }
    // a collection with NAMED vectors: the shape the adapter has no single embedding for
    await api("/collections/dlway_live_named", "PUT", { vectors: { text: { size: 3, distance: "Dot" }, image: { size: 2, distance: "Dot" } } });
    await api("/collections/dlway_live_named/points?wait=true", "PUT", { points: [{ id: 1, vector: { text: [1, 0, 0], image: [0, 1] }, payload: { label: "a" } }] });
  });

  afterAll(async () => {
    for (const name of ["dlway_live_docs", "dlway_live_named"]) await fetch(`${URL_ENV}/collections/${name}`, { method: "DELETE", headers }).catch(() => {});
    const { evictPool } = await import("@/lib/database/pool");
    await evictPool("live-qdrant");
  });

  it("connects with the key, and a server that wants a key refuses a connection without one in words that say so", async () => {
    const a = await adapter();
    expect((await a.test(ctx)).ok).toBe(true);
    if (KEY) await expect(a.test(connection(undefined))).rejects.toThrow(/failed: 401/);
  });

  it("lists the collections, and describes one by its payload keys plus id and embedding", async () => {
    const a = await adapter();
    const names = (await a.listSchemas(ctx)).schemas.flatMap((s) => s.tables.map((t) => t.ref.name));
    expect(names).toEqual(expect.arrayContaining(["dlway_live_docs", "dlway_live_named"]));
    const described = await a.describeTable(ctx, ref("dlway_live_docs"));
    expect(described.columns?.map((c) => c.name)).toEqual(["id", "title", "n", "tag", "flag", "nested", "tags", "embedding"]);
  });

  it("counts the points", async () => {
    const a = await adapter();
    expect(await a.estimatedCount(ctx, ref("dlway_live_docs"))).toBe(POINTS);
  });

  it("reads every point once, in id order, a page at a time, and the values keep their shape", async () => {
    const a = await adapter();
    const ids: number[] = [];
    let first: Record<string, unknown> | undefined;
    for (let offset = 0; offset < POINTS; offset += 500) {
      const page = await a.queryBatch(ctx, ref("dlway_live_docs"), { limit: 500, offset });
      first ??= page.records[0];
      ids.push(...page.records.map((r) => Number(r.id)));
    }
    expect(ids).toHaveLength(POINTS);
    expect(new Set(ids).size).toBe(POINTS);
    expect(ids).toEqual([...ids].sort((x, y) => x - y));
    expect(first).toMatchObject({ id: 1, title: "doc 1", n: 1, tag: "odd", flag: "false" }); // a boolean arrives as text, a number (an id that reads as one too) as a number
    expect(JSON.parse(String(first!.nested))).toEqual({ a: 1 }); // a nested payload as JSON text
    expect(JSON.parse(String(first!.tags))).toEqual(["x", "t1"]);
    expect(JSON.parse(String(first!.embedding))).toHaveLength(4);
  });

  it("a page that starts past the last point is empty, not an error", async () => {
    const a = await adapter();
    // (with 100-row pages an offset this far is past the depth limit instead — see the next test; 5,000-row pages, which is what the pipeline step asks for, get there)
    expect((await a.queryBatch(ctx, ref("dlway_live_docs"), { limit: 5000, offset: POINTS })).records).toEqual([]);
  });

  it("walking to a deep offset has a stated limit: 20 pages of the page size, so a small page can't reach the end of a big collection", async () => {
    const a = await adapter();
    // 100 rows a page: 20 pages reach point 2,000 and no further
    await expect(a.queryBatch(ctx, ref("dlway_live_docs"), { limit: 100, offset: 2200 })).rejects.toThrow(/too deep to reach/);
    // the pipeline step asks for 5,000 at a time, which reads this whole collection in one page — and, 20 pages of 5,000 being the most it can walk, a collection of more than 100,000 points can't be read through it
    expect((await a.queryBatch(ctx, ref("dlway_live_docs"), { limit: 5000, offset: 0 })).records).toHaveLength(POINTS);
  });

  it("a collection with named vectors is read without a crash, but its embedding column is empty: the adapter has no single vector to show", async () => {
    const a = await adapter();
    const page = await a.queryBatch(ctx, ref("dlway_live_named"), { limit: 10 });
    expect(page.records).toHaveLength(1);
    expect(page.records[0]).toMatchObject({ id: 1, label: "a", embedding: "" });
  });

  it("a collection that doesn't exist says so", async () => {
    const a = await adapter();
    await expect(a.queryBatch(ctx, ref("dlway_live_nope"), { limit: 10 })).rejects.toThrow(/404/);
  });
});
