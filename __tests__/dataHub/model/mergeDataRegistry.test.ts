import { describe, it, expect } from "vitest";
import { mergeDataRegistry } from "../../../lib/dataHub/model/mergeDataRegistry";
import type { DataRegistry, DataSource } from "../../../lib/dataHub/types";

function inlineSource(id: string, extra: Partial<DataSource> = {}): DataSource {
  return {
    access: "inline",
    id,
    name: id,
    headers: ["a"],
    rows: [[1]],
    records: [{ a: 1 }],
    addedAt: 1000,
    ...extra,
  } as DataSource;
}

const reg = (sources: DataSource[], activeId: string | null = null): DataRegistry => ({ sources, activeId });

describe("lib/dataHub/model/mergeDataRegistry.ts", () => {
  it("keeps the current query-backed source when the fresh one for that id is a plain reconstruction", () => {
    const live = inlineSource("db1", { sourceKind: "databaseQuery", queryBacked: true, databaseToken: "tok-abc", connectionId: "conn-1" });
    const reconstructed = inlineSource("db1"); // no token / queryBacked — the model catch-up's version
    const merged = mergeDataRegistry(reg([live]), reg([reconstructed]));
    expect(merged.sources).toHaveLength(1);
    expect(merged.sources[0]).toBe(live);
    expect((merged.sources[0] as DataSource & { databaseToken?: string }).databaseToken).toBe("tok-abc");
  });

  it("takes the fresh version for a plain file source (no query-backed preservation)", () => {
    const oldFile = inlineSource("f1", { rows: [[1]] });
    const newFile = inlineSource("f1", { rows: [[1], [2], [3]] });
    const merged = mergeDataRegistry(reg([oldFile]), reg([newFile]));
    expect(merged.sources[0]).toBe(newFile);
  });

  it("takes the fresh version when BOTH are query-backed (a genuinely newer token wins)", () => {
    const oldLive = inlineSource("db1", { queryBacked: true, databaseToken: "old" });
    const newLive = inlineSource("db1", { queryBacked: true, databaseToken: "new" });
    const merged = mergeDataRegistry(reg([oldLive]), reg([newLive]));
    expect(merged.sources[0]).toBe(newLive);
  });

  it("keeps an authenticated binding when reconstruction cannot renew its token", () => {
    const live = inlineSource("db1", { queryBacked: true, databaseToken: "current", connectionId: "conn-1" });
    const incomplete = inlineSource("db1", { queryBacked: true, connectionId: "conn-1" });
    expect(mergeDataRegistry(reg([live]), reg([incomplete])).sources[0]).toBe(live);
  });

  it("does not resurrect a query-backed source that the fresh registry dropped entirely (e.g. after removal)", () => {
    const live = inlineSource("db1", { queryBacked: true, databaseToken: "tok" });
    const merged = mergeDataRegistry(reg([live]), reg([]));
    expect(merged.sources).toEqual([]);
  });

  it("adds a brand-new fresh source that wasn't in the current registry", () => {
    const merged = mergeDataRegistry(reg([]), reg([inlineSource("f1")]));
    expect(merged.sources.map((s) => s.id)).toEqual(["f1"]);
  });

  it("preserves the fresh registry's ordering and activeId", () => {
    const merged = mergeDataRegistry(
      reg([inlineSource("a"), inlineSource("b")], "a"),
      reg([inlineSource("b"), inlineSource("a")], "b"),
    );
    expect(merged.sources.map((s) => s.id)).toEqual(["b", "a"]);
    expect(merged.activeId).toBe("b");
  });

  it("recognizes query-backed via sourceKind alone (no explicit queryBacked flag)", () => {
    const live = inlineSource("db1", { sourceKind: "databaseQuery" });
    const merged = mergeDataRegistry(reg([live]), reg([inlineSource("db1")]));
    expect(merged.sources[0]).toBe(live);
  });
});
