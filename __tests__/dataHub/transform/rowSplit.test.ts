import { describe, it, expect } from "vitest";
import "../../../lib/ml/preprocessing/transforms";
import { getTransform } from "../../../lib/ml/preprocessing/registry";
import { dfFromRecords } from "../../../lib/ml/preprocessing/types";
import { assignRowSplit, hash32, partSizes, strata, summariseSplit, type RowSplitConfig } from "../../../lib/dataHub/transform/rowSplit";

const config = (over: Partial<RowSplitConfig> = {}): RowSplitConfig => ({ mode: "random", train: 0.7, val: 0.15, test: 0.15, seed: 42, ...over });
const count = (parts: readonly string[], part: string) => parts.filter((p) => p === part).length;

/** 1000 customers: 26.5% churn, a tenure that grows with the row, a customer id with 4 rows per customer. */
const customers = Array.from({ length: 1000 }, (_, i) => ({
  id: `r${i}`,
  customer: `c${Math.floor(i / 4)}`,
  churn: (i * 37) % 1000 < 265 ? "Yes" : "No",
  tenure: i,
  signup: new Date(Date.UTC(2020, 0, 1) + i * 86_400_000).toISOString().slice(0, 10),
}));
const dataOf = (column?: string, keyColumn?: string) => ({
  rowCount: customers.length,
  key: (i: number) => (keyColumn ? String((customers[i] as Record<string, unknown>)[keyColumn]) : String(i)),
  value: column ? (i: number) => (customers[i] as Record<string, unknown>)[column] : undefined,
});

describe("hashing", () => {
  it("is the same for the same seed and text, and differs otherwise", () => {
    expect(hash32(1, "abc")).toBe(hash32(1, "abc"));
    expect(hash32(1, "abc")).not.toBe(hash32(2, "abc"));
    expect(hash32(1, "abc")).not.toBe(hash32(1, "abd"));
    expect(hash32(5, "")).toBeGreaterThanOrEqual(0);
  });
  it("spreads evenly: the top bit of 20,000 keys is set about half the time", () => {
    const ones = Array.from({ length: 20_000 }, (_, i) => hash32(7, `k${i}`) >>> 31).reduce((a, b) => a + b, 0);
    expect(ones / 20_000).toBeGreaterThan(0.48);
    expect(ones / 20_000).toBeLessThan(0.52);
  });
});

describe("part sizes", () => {
  it("are exact to the row and add up", () => {
    expect(partSizes(1000, { train: 0.7, val: 0.15, test: 0.15 })).toEqual({ train: 700, val: 150, test: 150 });
    expect(partSizes(7043, { train: 70, val: 15, test: 15 })).toEqual({ train: 4930, val: 1056, test: 1057 });
    expect(partSizes(10, { train: 1, val: 0, test: 0 })).toEqual({ train: 10, val: 0, test: 0 });
    expect(partSizes(0, { train: 1, val: 1, test: 1 })).toEqual({ train: 0, val: 0, test: 0 });
    expect(partSizes(5, { train: 0, val: 0, test: 0 })).toEqual({ train: 5, val: 0, test: 0 });
  });
});

describe("strata", () => {
  it("uses a text column's values, and a missing value is its own stratum", () => {
    expect(strata(["a", "b", null, "", "a"])).toEqual(["a", "b", "(empty)", "(empty)", "a"]);
  });
  it("puts a number column with many values into quartiles", () => {
    const labels = strata(Array.from({ length: 100 }, (_, i) => i));
    expect([...new Set(labels)].sort()).toEqual(["q1", "q2", "q3", "q4"]);
    expect(labels.filter((l) => l === "q1")).toHaveLength(25);
    expect(strata([1, 2, 3, 1, 2, 3])).toEqual(["1", "2", "3", "1", "2", "3"]);
  });
});

describe("random", () => {
  it("gives exactly the sizes asked for, and the same split for the same seed", () => {
    const a = assignRowSplit(dataOf(), config());
    expect([count(a.parts, "train"), count(a.parts, "val"), count(a.parts, "test")]).toEqual([700, 150, 150]);
    expect(assignRowSplit(dataOf(), config()).parts).toEqual(a.parts);
    expect(assignRowSplit(dataOf(), config({ seed: 43 })).parts).not.toEqual(a.parts);
  });

  it("shuffles: the first hundred rows are not all train", () => {
    const parts = assignRowSplit(dataOf(), config()).parts;
    expect(count(parts.slice(0, 100), "train")).toBeGreaterThan(55);
    expect(count(parts.slice(0, 100), "train")).toBeLessThan(85);
  });

  it("keeps a row's part when its id is its key, whatever its position", () => {
    const keyed = assignRowSplit(dataOf(undefined, "id"), config()).parts;
    // The same rows in reverse order get the same parts.
    const reversed = [...customers].reverse();
    const again = assignRowSplit({ rowCount: reversed.length, key: (i) => reversed[i].id }, config()).parts;
    for (let i = 0; i < customers.length; i++) expect(again[customers.length - 1 - i]).toBe(keyed[i]);
  });
});

describe("stratified", () => {
  it("gives every part the same share of churners, within one point", () => {
    const { parts } = assignRowSplit(dataOf("churn"), config({ mode: "stratified", column: "churn" }));
    const overall = customers.filter((c) => c.churn === "Yes").length / customers.length;
    for (const part of ["train", "val", "test"] as const) {
      const rows = customers.filter((_, i) => parts[i] === part);
      const share = rows.filter((c) => c.churn === "Yes").length / rows.length;
      expect(Math.abs(share - overall)).toBeLessThan(0.01);
    }
    expect(Math.abs(count(parts, "train") - 700)).toBeLessThanOrEqual(2);
  });

  it("balances a number column by quartile", () => {
    const { parts } = assignRowSplit(dataOf("tenure"), config({ mode: "stratified", column: "tenure" }));
    const summary = summariseSplit(parts, customers.map((c) => c.tenure));
    for (const part of summary.parts) for (const b of part.balance) expect(Math.abs(b.share - 0.25)).toBeLessThan(0.03);
  });
});

describe("grouped", () => {
  it("keeps every row of a customer in one part, with parts close to the sizes asked for", () => {
    const { parts } = assignRowSplit(dataOf("customer"), config({ mode: "grouped", column: "customer" }));
    const byCustomer = new Map<string, Set<string>>();
    customers.forEach((c, i) => byCustomer.set(c.customer, (byCustomer.get(c.customer) ?? new Set()).add(parts[i])));
    expect([...byCustomer.values()].every((s) => s.size === 1)).toBe(true);
    expect(Math.abs(count(parts, "train") - 700)).toBeLessThanOrEqual(8);
    expect(count(parts, "val")).toBeGreaterThan(130);
    expect(count(parts, "test")).toBeGreaterThan(130);
  });

  it("treats a row with no group as a group of its own, and says how many", () => {
    const data = { rowCount: 20, key: (i: number) => String(i), value: (i: number) => (i < 6 ? "" : `g${i % 3}`) };
    const result = assignRowSplit(data, config({ mode: "grouped", column: "g" }));
    expect(result.notes.emptyValues).toBe(6);
    expect(result.parts).toHaveLength(20);
  });
});

describe("by time", () => {
  it("trains on the oldest rows and tests on the newest", () => {
    const { parts } = assignRowSplit(dataOf("signup"), config({ mode: "time", column: "signup" }));
    expect(parts.slice(0, 700).every((p) => p === "train")).toBe(true);
    expect(parts.slice(700, 850).every((p) => p === "val")).toBe(true);
    expect(parts.slice(850).every((p) => p === "test")).toBe(true);
  });

  it("orders by the date, not the row position, and puts rows with no date first (in train)", () => {
    const rows = [{ d: "2024-03-01" }, { d: "2020-01-01" }, { d: "" }, { d: "2022-06-01" }, { d: "2023-01-01" }];
    const result = assignRowSplit({ rowCount: 5, key: (i) => String(i), value: (i) => rows[i].d }, config({ mode: "time", train: 0.6, val: 0.2, test: 0.2, column: "d" }));
    expect(result.parts).toEqual(["test", "train", "train", "train", "val"]);
    expect(result.notes.emptyValues).toBe(1);
  });
});

describe("keeping the test rows", () => {
  it("leaves rows already in test where they are and deals the others between train and validation", () => {
    const first = assignRowSplit(dataOf(), config()).parts;
    const existing = (i: number) => first[i];
    const redrawn = assignRowSplit({ ...dataOf(), existing }, config({ seed: 99, lockTest: true }));
    for (let i = 0; i < first.length; i++) if (first[i] === "test") expect(redrawn.parts[i]).toBe("test");
    expect(redrawn.notes.lockedTest).toBe(150);
    expect(count(redrawn.parts, "test")).toBe(150);
    // Train and validation were redrawn from the other 850 in the proportion 70:15.
    expect(Math.abs(count(redrawn.parts, "train") - 700)).toBeLessThanOrEqual(1);
    expect(redrawn.parts.filter((p, i) => p !== "test" && first[i] !== "test").length).toBe(850);
    const changed = first.filter((p, i) => p !== "test" && p !== redrawn.parts[i]).length;
    expect(changed).toBeGreaterThan(50);
  });
});

describe("the summary the screen draws", () => {
  it("counts each part and gives the mix of a column in each", () => {
    const parts = ["train", "train", "val", "test", "train", "test"] as const;
    const summary = summariseSplit(parts, ["Yes", "No", "Yes", "No", "No", "Yes"]);
    expect(summary.strata).toEqual(["No", "Yes"]);
    expect(summary.parts.map((p) => p.rows)).toEqual([3, 1, 2]);
    expect(summary.parts[0].balance).toEqual([{ stratum: "No", rows: 2, share: 2 / 3 }, { stratum: "Yes", rows: 1, share: 1 / 3 }]);
    expect(summariseSplit(parts).strata).toEqual(["all rows"]);
  });
});

describe("the row-split transform", () => {
  const df = dfFromRecords(customers.map((c) => ({ id: c.id, churn: c.churn, tenure: c.tenure })));
  const run = (params: Record<string, unknown>, frame = df) => getTransform("row-split")!.fitTransform(frame, params as never).result;

  it("adds a split column with the sizes asked for", () => {
    const out = run({ mode: "random", trainPercent: 60, valPercent: 20, testPercent: 20, seed: 1 });
    const split = out.df.columns.find((c) => c.name === "split")!;
    expect(split.values.filter((v) => v === "train")).toHaveLength(600);
    expect(split.values.filter((v) => v === "val")).toHaveLength(200);
    expect(out.df.columns.map((c) => c.name)).toEqual(["id", "churn", "tenure", "split"]);
    expect(out.diagnostics?.[0]).toBe("Split: train=600, val=200, test=200");
  });

  it("balances on a column, and uses an id column as the row key", () => {
    const out = run({ mode: "stratified", column: "churn", keyColumn: "id", trainPercent: 70, valPercent: 15, testPercent: 15, seed: 3 });
    const split = out.df.columns.find((c) => c.name === "split")!.values as string[];
    const share = (part: string) => {
      const idx = split.map((p, i) => (p === part ? i : -1)).filter((i) => i >= 0);
      return idx.filter((i) => customers[i].churn === "Yes").length / idx.length;
    };
    expect(Math.abs(share("train") - share("test"))).toBeLessThan(0.01);
  });

  it("replaces a split column that is already there, and keeps the test rows when asked", () => {
    const first = run({ mode: "random", seed: 1 });
    const again = run({ mode: "random", seed: 2, lockTest: true }, first.df);
    expect(again.df.columns.filter((c) => c.name === "split")).toHaveLength(1);
    const a = first.df.columns.find((c) => c.name === "split")!.values;
    const b = again.df.columns.find((c) => c.name === "split")!.values;
    a.forEach((v, i) => v === "test" && expect(b[i]).toBe("test"));
  });

  it("says which column it needs when the mode wants one", () => {
    expect(() => run({ mode: "stratified" })).toThrow(/balance/);
    expect(() => run({ mode: "grouped" })).toThrow(/group by/);
    expect(() => run({ mode: "time" })).toThrow(/order by/);
  });

  it("is not offered in any palette", () => {
    expect(getTransform("row-split")!.surfaces).toEqual([]);
  });
});
