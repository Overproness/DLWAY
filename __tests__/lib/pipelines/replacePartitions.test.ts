// Replacing whole partitions of a table: which rows go, which stay, where the new rows land, and when nothing changes.

import { describe, it, expect } from "vitest";
import { dfFromRecords, dfToRecords } from "../../../lib/ml/preprocessing/types";
import { replacePartitions } from "../../../lib/pipelines/data/replacePartitions";

const table = (rows: Record<string, unknown>[]) => dfFromRecords(rows);
const rowsOf = (result: ReturnType<typeof replacePartitions>) => {
  if (!result.ok) throw new Error(result.message);
  return dfToRecords(result.df);
};

const march = [
  { month: "2026-01", day: 1, n: 1 },
  { month: "2026-01", day: 2, n: 1 },
  { month: "2026-02", day: 1, n: 2 },
  { month: "2026-03", day: 1, n: 3 },
];

describe("replacePartitions", () => {
  it("starts a table from the incoming rows when there isn't one", () => {
    const result = replacePartitions(null, table(march.slice(0, 3)), "month");
    expect(rowsOf(result)).toEqual(march.slice(0, 3));
    expect(result).toMatchObject({ ok: true, replaced: 0, added: 2, rowsRemoved: 0, rowsAdded: 3, unchanged: false });
  });

  it("replaces every row of a partition that comes in again, in place, and leaves the others alone", () => {
    const incoming = table([{ month: "2026-02", day: 1, n: 20 }, { month: "2026-02", day: 2, n: 20 }]);
    const result = replacePartitions(table(march), incoming, "month");
    expect(rowsOf(result)).toEqual([
      { month: "2026-01", day: 1, n: 1 },
      { month: "2026-01", day: 2, n: 1 },
      { month: "2026-02", day: 1, n: 20 },
      { month: "2026-02", day: 2, n: 20 },
      { month: "2026-03", day: 1, n: 3 },
    ]);
    expect(result).toMatchObject({ replaced: 1, added: 0, rowsRemoved: 1, rowsAdded: 2, unchanged: false });
  });

  it("drops a row that is gone from the source. The partition holds exactly what came in", () => {
    const result = replacePartitions(table(march), table([{ month: "2026-01", day: 1, n: 1 }]), "month");
    expect(rowsOf(result).filter((r) => r.month === "2026-01")).toEqual([{ month: "2026-01", day: 1, n: 1 }]);
    expect(result).toMatchObject({ rowsRemoved: 2, rowsAdded: 1 });
  });

  it("adds partitions the table doesn't have after the existing ones, in arrival order", () => {
    const incoming = table([{ month: "2026-05", day: 1, n: 5 }, { month: "2026-04", day: 1, n: 4 }, { month: "2026-05", day: 2, n: 5 }]);
    const result = replacePartitions(table(march), incoming, "month");
    expect(rowsOf(result).map((r) => r.month)).toEqual(["2026-01", "2026-01", "2026-02", "2026-03", "2026-05", "2026-05", "2026-04"]);
    expect(result).toMatchObject({ replaced: 0, added: 2, rowsRemoved: 0, rowsAdded: 3 });
  });

  it("is idempotent: the same partition again gives the same table, and says nothing changed", () => {
    const again = table(march.filter((r) => r.month === "2026-02"));
    const result = replacePartitions(table(march), again, "month");
    expect(rowsOf(result)).toEqual(march);
    expect(result).toMatchObject({ ok: true, unchanged: true });
    // the middle partition of three stays in the middle, so a repeat never reshuffles the table
    const twice = replacePartitions(result.ok ? result.df : null, again, "month");
    expect(twice).toMatchObject({ unchanged: true });
  });

  it("reads partition values as they read: 1 and \"1\" are the same partition", () => {
    const existing = table([{ p: 1, v: "a" }, { p: 2, v: "b" }]);
    const incoming = table([{ p: "1", v: "z" }]);
    const result = replacePartitions(existing, incoming, "p");
    expect(rowsOf(result).map((r) => r.v)).toEqual(["z", "b"]);
    expect(result).toMatchObject({ replaced: 1 });
  });

  it("keeps existing rows that have no partition value, since they can't be matched", () => {
    const existing = table([{ p: "a", v: 1 }, { p: null, v: 2 }, { p: "b", v: 3 }]);
    const result = replacePartitions(existing, table([{ p: "a", v: 10 }]), "p");
    expect(rowsOf(result)).toEqual([{ p: "a", v: 10 }, { p: null, v: 2 }, { p: "b", v: 3 }]);
  });

  it("refuses incoming rows with no partition, and a missing or blank partition column, saying what to do", () => {
    const noValue = replacePartitions(table(march), table([{ month: null, day: 1, n: 1 }, { month: "2026-01", day: 1, n: 1 }]), "month");
    expect(noValue).toMatchObject({ ok: false, message: expect.stringContaining("1 of the incoming rows has no value in \"month\"") });
    expect(replacePartitions(table(march), table([{ day: 1 }]), "month")).toMatchObject({ ok: false, message: expect.stringContaining("isn't in the rows coming in") });
    expect(replacePartitions(table([{ day: 1 }]), table(march), "month")).toMatchObject({ ok: false, message: expect.stringContaining("isn't in the table being updated") });
    expect(replacePartitions(table(march), table(march), "  ")).toMatchObject({ ok: false, message: expect.stringContaining("Pick the column") });
    expect(replacePartitions(table(march), { columns: [], rowCount: 0 }, "month")).toMatchObject({ ok: false });
  });

  it("adds columns the table doesn't have yet, leaving older rows empty there, and keeps a column of mixed kinds as text", () => {
    const existing = table([{ p: "a", v: 1 }, { p: "b", v: 2 }]);
    const result = replacePartitions(existing, table([{ p: "a", v: "one", extra: "x" }]), "p");
    if (!result.ok) throw new Error(result.message);
    expect(result.addedColumns).toEqual(["extra"]);
    expect(result.df.columns.map((c) => c.name)).toEqual(["p", "v", "extra"]);
    expect(result.df.columns.find((c) => c.name === "v")!.type).toBe("string");
    expect(result.df.columns.find((c) => c.name === "extra")!.values).toEqual(["x", null]);
    expect(result.unchanged).toBe(false);
  });
});
