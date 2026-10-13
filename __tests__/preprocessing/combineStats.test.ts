import { describe, it, expect } from "vitest";
import "../../lib/ml/preprocessing/transforms";
import { joinMatchStats, matchSentence, suggestKeyPairs, unionShape } from "../../lib/ml/preprocessing/transforms/combine/combineStats";
import { join } from "../../lib/ml/preprocessing/transforms/combine/join";
import { dfFromRecords } from "../../lib/ml/preprocessing/types";

const customers = dfFromRecords([
  { id: 1, name: "Ann" },
  { id: 2, name: "Bo" },
  { id: 3, name: "Cy" },
  { id: 4, name: "Di" },
  { id: null, name: "Ed" },
]);
const orders = dfFromRecords([
  { customer: 1, total: 10 },
  { customer: 1, total: 20 },
  { customer: 3, total: 30 },
  { customer: 9, total: 40 },
]);

describe("joinMatchStats", () => {
  it("counts the left rows that find a partner, the right rows that are one, and the pairs", () => {
    const stats = joinMatchStats(customers, orders, [{ left: "id", right: "customer" }])!;
    expect(stats).toEqual({ leftRows: 5, matchedLeftRows: 2, rightRows: 4, matchedRightRows: 3, repeatedRightKeys: 1, pairs: 3 });
  });

  it("agrees with what the join itself reports", () => {
    const params = { keyPairs: [{ left: "id", right: "customer" }], joinType: "left", fuzzyMatch: false, fuzzyThreshold: 2, fuzzyMethod: "levenshtein", columnConflictResolution: "suffix_both", manualRenames: {} } as never;
    const { result } = join.fitTransformMulti!([customers, orders], params);
    const stats = joinMatchStats(customers, orders, [{ left: "id", right: "customer" }])!;
    expect(result.diagnostics[0]).toContain(`(${stats.matchedLeftRows} left rows matched)`);
    // An inner join makes one row per pair.
    const inner = join.fitTransformMulti!([customers, orders], { ...(params as object), joinType: "inner" } as never);
    expect(inner.result.df.rowCount).toBe(stats.pairs);
  });

  it("matches on several columns together", () => {
    const left = dfFromRecords([{ a: 1, b: "x" }, { a: 1, b: "y" }, { a: 2, b: "x" }]);
    const right = dfFromRecords([{ a: 1, b: "x" }, { a: 2, b: "y" }]);
    const stats = joinMatchStats(left, right, [{ left: "a", right: "a" }, { left: "b", right: "b" }])!;
    expect(stats.matchedLeftRows).toBe(1);
    expect(stats.pairs).toBe(1);
  });

  it("compares keys as text, as the join does: 1 and 1.0 written the same way match, a number and its text match", () => {
    const left = dfFromRecords([{ k: "7" }, { k: "8" }]);
    const right = dfFromRecords([{ k: 7 }, { k: 9 }]);
    expect(joinMatchStats(left, right, [{ left: "k", right: "k" }])!.matchedLeftRows).toBe(1);
  });

  it("is null while the keys are incomplete or name a column that is not there", () => {
    expect(joinMatchStats(customers, orders, [])).toBeNull();
    expect(joinMatchStats(customers, orders, [{ left: "id", right: "" }])).toBeNull();
    expect(joinMatchStats(customers, orders, [{ left: "id", right: "nope" }])).toBeNull();
    expect(joinMatchStats(customers, orders, [{ left: "nope", right: "customer" }])).toBeNull();
  });

  it("copes with an empty table", () => {
    const none = { columns: orders.columns.map((c) => ({ ...c, values: [] })), rowCount: 0 };
    expect(joinMatchStats(customers, none, [{ left: "id", right: "customer" }])).toMatchObject({ matchedLeftRows: 0, matchedRightRows: 0, pairs: 0 });
  });
});

describe("suggestKeyPairs", () => {
  it("offers the columns the two tables share, identifier-like names first, ignoring case", () => {
    expect(suggestKeyPairs(["name", "CustomerID", "city"], ["city", "customerid", "total"])).toEqual([
      { left: "CustomerID", right: "customerid" },
      { left: "city", right: "city" },
    ]);
    expect(suggestKeyPairs(["id", "code"], ["code", "id"]).map((p) => p.left)).toEqual(["id", "code"]);
  });

  it("recognises the usual spellings of a key, and not words that merely end in them", () => {
    const names = ["user_id", "order id", "ID", "product_key", "zip_code", "valid", "paid", "grid"];
    const picked = suggestKeyPairs(names, names).map((p) => p.left);
    // "valid", "paid" and "grid" end in "id" but are not keys, "[a-z]id" is the camel-case form (customerId), which they would also match: only the
    // spelled keys must come before the rest.
    expect(picked.slice(0, 5).sort()).toEqual(["ID", "order id", "product_key", "user_id", "zip_code"].sort());
  });

  it("offers nothing when no column is shared", () => {
    expect(suggestKeyPairs(["a"], ["b"])).toEqual([]);
  });
});

describe("unionShape", () => {
  const first = dfFromRecords([{ id: 1, city: "Oslo", n: 3 }]);
  const second = dfFromRecords([{ id: "a", city: "Rome", extra: 1 }, { id: "b", city: "Bern", extra: 2 }]);

  it("lists what is shared, what only one table has, and what changes kind", () => {
    const shape = unionShape([first, second]);
    expect(shape.tables).toEqual([{ rows: 1, columns: 3 }, { rows: 2, columns: 3 }]);
    expect(shape.shared).toEqual(["id", "city"]);
    expect(shape.onlyIn).toEqual([["n"], ["extra"]]);
    expect(shape.typeConflicts).toEqual([{ name: "id", types: ["float64", "string"] }]);
    expect(shape.sameWidth).toBe(true);
  });

  it("says when the tables are different widths", () => {
    const wide = dfFromRecords([{ a: 1, b: 2, c: 3, d: 4 }]);
    expect(unionShape([first, wide]).sameWidth).toBe(false);
  });

  it("with identical columns has nothing to report", () => {
    const shape = unionShape([first, first]);
    expect(shape.onlyIn).toEqual([[], []]);
    expect(shape.typeConflicts).toEqual([]);
  });
});

describe("matchSentence", () => {
  const stats = joinMatchStats(customers, orders, [{ left: "id", right: "customer" }])!;

  it("says what happens to the rows that find no partner, for each way of joining", () => {
    const where = "In the 5 rows shown";
    expect(matchSentence(stats, "inner", where)).toBe("In the 5 rows shown, 2 of 5 left rows find a partner; the other 3 are dropped.");
    expect(matchSentence(stats, "left", where)).toBe("In the 5 rows shown, 2 of 5 left rows find a partner; the other 3 are kept with empty columns from the right.");
    expect(matchSentence(stats, "right", where)).toBe("In the 5 rows shown, 3 of 4 right rows find a partner; the other 1 are kept with empty columns from the left.");
    expect(matchSentence(stats, "outer", where)).toBe("In the 5 rows shown, 2 of 5 left rows find a partner. 3 left and 1 right rows are kept with empty columns from the other side.");
    expect(matchSentence(stats, "anti_left", where)).toBe("In the 5 rows shown, 3 of 5 left rows have no partner: those are the ones kept.");
    expect(matchSentence(stats, "anti_right", where)).toBe("In the 5 rows shown, 1 of 4 right rows have no partner: those are the ones kept.");
  });

  it("writes big numbers with separators", () => {
    const big = { leftRows: 7043, matchedLeftRows: 6980, rightRows: 12000, matchedRightRows: 11000, repeatedRightKeys: 0, pairs: 7000 };
    expect(matchSentence(big, "inner", "Here")).toContain(`${(6980).toLocaleString()} of ${(7043).toLocaleString()}`);
  });
});
