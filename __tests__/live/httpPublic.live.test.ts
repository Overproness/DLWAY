// Opt-in: the REAL HTTP (REST/JSON) adapter against a REAL public API, fetched over the network — paging, a nested records path, and the failures a person will meet (a missing
// endpoint, an object where a list was expected).
//
// Skipped unless DLWAY_LIVE_HTTP=1, because it calls a third party's server (JSONPlaceholder, a free fake API for testing):
//   DLWAY_LIVE_HTTP=1 npx vitest run __tests__/live/httpPublic.live.test.ts

import { describe, it, expect } from "vitest";

const ENABLED = process.env.DLWAY_LIVE_HTTP === "1";
const HOST = "https://jsonplaceholder.typicode.com";

describe.skipIf(!ENABLED)("the HTTP adapter against a real public API", { timeout: 60_000 }, () => {
  const connection = (config: Record<string, unknown>) =>
    ({ connection: { id: "live-http", userId: "u", name: "posts", engine: "http", adminMode: false, config, secrets: {}, createdAt: "", updatedAt: "" } }) as never;
  const paged = { baseUrl: `${HOST}/posts`, paginationStrategy: "offset", pageParam: "_start", limitParam: "_limit" };
  const ref = { engine: "http" as const, kind: "table" as const, name: "posts" };
  const adapter = async () => (await import("@/lib/database/adapters")).getDatabaseAdapter("http");

  it("connects and describes the columns of the records", async () => {
    const a = await adapter();
    expect((await a.test(connection(paged))).ok).toBe(true);
    const described = await a.describeTable(connection(paged), ref);
    expect((described.columns ?? []).map((c) => c.name)).toEqual(["userId", "id", "title", "body"]);
  });

  it("pages through all 100 posts by offset, each once and in order", async () => {
    const a = await adapter();
    const ids: number[] = [];
    let offset = 0;
    let pages = 0;
    for (; pages < 20; pages++) {
      const result = await a.queryBatch(connection(paged), ref, { limit: 30, offset });
      ids.push(...result.records.map((r) => Number(r.id)));
      if (result.nextOffset == null) break;
      offset = result.nextOffset;
    }
    expect(ids).toHaveLength(100);
    expect(new Set(ids).size).toBe(100);
    expect(ids).toEqual([...ids].sort((x, y) => x - y));
    expect(pages + 1).toBe(4); // 30 + 30 + 30 + 10
  });

  it("follows a records path into a wrapped response, and says so when the path is wrong", async () => {
    const a = await adapter();
    // /todos?_limit gives a bare array; there is no public wrapped endpoint here, so the path error is the part that can be checked for real
    const wrong = await a.queryBatch(connection({ baseUrl: `${HOST}/posts`, recordsPath: "data.items" }), ref, { limit: 5 }).catch((err: Error) => err);
    expect(wrong).toBeInstanceOf(Error);
    expect((wrong as Error).message).toMatch(/Records path "data.items" not found in response/);
  });

  it("explains an object where a list was expected, and a missing endpoint", async () => {
    const a = await adapter();
    const object = await a.queryBatch(connection({ baseUrl: `${HOST}/users/1` }), ref, { limit: 5 }).catch((err: Error) => err);
    expect((object as Error).message).toMatch(/not a JSON array(?:, |: |\. | - )set a records path/);
    const missing = await a.queryBatch(connection({ baseUrl: `${HOST}/no-such-endpoint-for-dlway` }), ref, { limit: 5 }).catch((err: Error) => err);
    expect((missing as Error).message).toMatch(/failed: 404/);
  });
});
