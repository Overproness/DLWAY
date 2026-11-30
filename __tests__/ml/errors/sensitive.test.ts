import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { beforeEach, describe, expect, it } from "vitest";
import { readErrorsPolicy, sensitiveColumns, sensitiveSliceLabel, writeErrorsPolicy } from "@/lib/ml/errors/sensitive";
import { compareGroups, groupsOf } from "@/lib/ml/errors/groups";
import type { FeatureColumn, RowPredictions } from "@/lib/ml/errors/types";
import { resetStudioDbHandle } from "@/lib/idb/schema";

const categorical = (name: string, values: (string | null)[]): FeatureColumn => ({ name, kind: "categorical", values });
const numeric = (name: string, values: (number | null)[]): FeatureColumn => ({ name, kind: "numeric", values });

describe("columns about people", () => {
  it("are found by the name of a protected characteristic, by personal data in them, and by the schema's group role", () => {
    const n = 40;
    const found = sensitiveColumns(
      [
        categorical("Gender", Array.from({ length: n }, (_, i) => (i % 2 ? "F" : "M"))),
        numeric("age", Array.from({ length: n }, (_, i) => 20 + i)),
        categorical("customer_email", Array.from({ length: n }, (_, i) => `p${i}@example.com`)),
        categorical("ward", Array.from({ length: n }, (_, i) => `w${i % 3}`)),
        numeric("income", Array.from({ length: n }, (_, i) => 1000 * i)),
        categorical("marital status", Array.from({ length: n }, () => "single")),
      ],
      ["ward"],
    );
    const by = Object.fromEntries(found.map((s) => [s.name, s.why]));
    expect(by.Gender).toBe("gender or sex");
    expect(by.age).toBe("age");
    expect(by["marital status"]).toBe("marital status");
    expect(by.customer_email).toMatch(/personal data: Email/);
    expect(by.ward).toBe("the schema's group role");
    expect(by.income).toBeUndefined();
  });

  it("does not take a column for a characteristic because a word is inside another word", () => {
    expect(sensitiveColumns([numeric("usage", [1, 2]), numeric("message_length", [3, 4]), numeric("passage", [1, 2])])).toEqual([]);
  });

  it("are worded as where the error rate differs", () => {
    expect(sensitiveSliceLabel("gender = F")).toBe("The error rate differs for gender = F");
  });
});

describe("the project's setting", () => {
  beforeEach(() => {
    (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
    resetStudioDbHandle();
  });

  it("leaves the columns out until someone turns it on, and keeps the choice", async () => {
    expect(await readErrorsPolicy("p1")).toEqual({ sensitiveInSlices: false });
    await writeErrorsPolicy("p1", { sensitiveInSlices: true });
    expect(await readErrorsPolicy("p1")).toEqual({ sensitiveInSlices: true });
    expect(await readErrorsPolicy("p2")).toEqual({ sensitiveInSlices: false });
  });
});

describe("comparing groups", () => {
  // 200 rows: group A is right 90% of the time, group B 60%; the model calls "yes" for 50% of A and 25% of B.
  const p: RowPredictions = { task: "classification", classes: ["no", "yes"], keyKind: "position", keys: [], actual: [], predicted: [], scores: null, rowsEvaluated: 200 };
  const group: string[] = [];
  for (let i = 0; i < 200; i++) {
    const a = i < 100;
    group.push(a ? "A" : "B");
    const j = i % 100;
    const actual = a ? (j < 50 ? 1 : 0) : j < 25 ? 1 : 0;
    const wrong = a ? j % 10 === 9 : j % 10 >= 6;
    p.keys.push(i);
    p.actual.push(actual);
    p.predicted.push(wrong ? 1 - actual : actual);
  }

  it("gives each group's share right with its interval, and the gap between groups", () => {
    const out = compareGroups(p, categorical("region", group))!;
    const a = out.groups.find((g) => g.group === "A")!;
    const b = out.groups.find((g) => g.group === "B")!;
    expect(a.rows).toBe(100);
    expect(a.accuracy).toBeCloseTo(0.9, 5);
    expect(b.accuracy).toBeCloseTo(0.6, 5);
    expect(a.accuracyInterval![0]).toBeLessThan(0.9);
    expect(a.accuracyInterval![1]).toBeGreaterThan(0.9);
    expect(out.gap).toBeCloseTo(0.3, 5);
  });

  it("gives a two-class model's rates per group (the fairness report), about the second class", () => {
    const out = compareGroups(p, categorical("region", group))!;
    expect(out.binary?.positiveClass).toBe("yes");
    const rateA = out.binary!.groups.find((g) => g.group === "A")!.selectionRate;
    const rateB = out.binary!.groups.find((g) => g.group === "B")!.selectionRate;
    expect(out.binary!.demographicParityDifference).toBeCloseTo(Math.abs(rateA - rateB), 10);
  });

  it("keeps a small group in the table but out of the gaps, and needs two groups", () => {
    const values = group.map((g, i) => (i === 0 ? "C" : g));
    const out = compareGroups(p, categorical("region", values))!;
    expect(out.groups.find((g) => g.group === "C")?.small).toBe(true);
    expect(compareGroups(p, categorical("one", group.map(() => "x")))).toBeNull();
  });

  it("cuts a number column into four groups of about the same size", () => {
    const groups = groupsOf(numeric("age", Array.from({ length: 100 }, (_, i) => i)));
    expect(new Set(groups).size).toBe(4);
    expect(groups.filter((g) => g === groups[0]).length).toBe(25);
  });
});
