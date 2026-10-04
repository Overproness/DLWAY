import { describe, expect, it } from "vitest";
import { readDatabaseSnapshot } from "@/lib/database/readSnapshot";
import type { DatabaseRowsResult } from "@/lib/database/types";

const page = (ids: number[], nextOffset: number | null): DatabaseRowsResult => ({ headers: ["id"], rows: ids.map(id => [id]), records: ids.map(id => ({ id })), columns: [], nextOffset });
describe("database snapshot reads", () => {
  it("reads beyond the preview cap, retaining the first page's key upper bound", async () => {
    const afters: unknown[] = [];
    const copy = await readDatabaseSnapshot(async options => {
      afters.push(options.keyset);
      const start = Number(options.keyset?.after?.[0] ?? 0);
      const end = Math.min(start + options.limit!, 6001);
      const result = page(Array.from({ length: end - start }, (_, i) => start + i + 1), null);
      result.paging = { consistency: "key", keyColumns: ["id"], upTo: [6001], nextAfter: end < 6001 ? [end] : null };
      return result;
    });
    expect(copy.rows).toHaveLength(6001);
    expect(copy.records[6000]).toEqual({ id: 6001 });
    expect(afters[1]).toEqual({ columns: ["id"], after: [5000], upTo: [6001] });
    expect(copy).toMatchObject({ truncated: false, consistency: "key" });
  });
  it("discloses truncation, while an exact-cap complete copy is not truncated", async () => {
    const run = (count: number) => readDatabaseSnapshot(async ({ offset = 0, limit = 0 }) => page(Array.from({ length: Math.min(limit, count - offset) }, (_, i) => i + offset), offset + limit < count ? offset + limit : null), 5);
    expect(await run(5)).toMatchObject({ truncated: false });
    expect(await run(6)).toMatchObject({ truncated: true });
    expect((await run(6)).rows).toHaveLength(5);
  });
  it("refuses a non-advancing page rather than looping or repeating rows", async () => {
    await expect(readDatabaseSnapshot(async () => page([1, 2], 0))).rejects.toThrow("advance");
  });
});
