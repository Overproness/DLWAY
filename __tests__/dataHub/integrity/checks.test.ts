// Each check is held to the table it was written for: found where something was planted, silent on the clean table, the right severity, and the evidence is exactly what was planted.

import { describe, expect, it } from "vitest";
import { scanIntegrity } from "../../../lib/dataHub/integrity/scan";
import type { IntegrityFinding, IntegrityReport } from "../../../lib/dataHub/integrity/types";
import { asInput, clean, regression, sortedAndSplitInOrder, sortedByLabel, texts, withConflicts, withDates, withExactDuplicates, withLabelNoise, withLeakyFeature, withNearDuplicates, withNearTexts, withPatients, withTargetCopies, withUnseenClass } from "./fixtures";

const find = (report: IntegrityReport, id: string): IntegrityFinding | undefined => report.findings.find((f) => f.id === id);
const ids = (report: IntegrityReport) => report.findings.map((f) => f.id);
const bad = (report: IntegrityReport) => report.findings.filter((f) => f.severity !== "info");

describe("the clean table", () => {
  it("has nothing to report, however deep it is looked at, and scores at the top", () => {
    const table = clean();
    const shallow = scanIntegrity(asInput(table));
    expect(bad(shallow)).toEqual([]);
    expect(shallow.score).toBeGreaterThanOrEqual(95);
    const deep = scanIntegrity(asInput(table), { deep: true });
    expect(bad(deep)).toEqual([]);
    expect(deep.score).toBeGreaterThanOrEqual(95);
    expect(deep.band).toBe("trusted");
    expect(deep.context).toMatchObject({ splitSource: "column", target: "label", task: "classification" });
    expect(deep.context.parts.train + deep.context.parts.validation + deep.context.parts.test).toBe(600);
  });
});

describe("S1, exact copies between parts", () => {
  it("finds the planted copies, and only them, as a blocking finding with the pairs as evidence", () => {
    const table = withExactDuplicates(clean(), 30);
    const report = scanIntegrity(asInput(table));
    const s1 = find(report, "S1:features")!;
    expect(s1.severity).toBe("blocking");
    expect(s1.measure.affectedRows).toBe(30);
    expect(s1.measure.score).toBe(1); // all with the same label
    expect([...s1.evidence.rows!].sort((a, b) => a - b)).toEqual([...table.planted].sort((a, b) => a - b).slice(0, 50));
    for (const [trainRow, testRow] of s1.evidence.pairs!) {
      expect(table.records[trainRow].split).toBe("train");
      expect(table.records[testRow].split).toBe("test");
      expect(table.records[trainRow].x1).toBe(table.records[testRow].x1);
    }
    expect(s1.title).toContain("30 validation and test rows are also in training");
    expect(report.score).toBeLessThanOrEqual(49);
    expect(report.band).toBe("untrusted");
    expect(s1.fixes.map((f) => f.kind)).toEqual(expect.arrayContaining(["remove-rows", "resplit", "review"]));
  });

  it("is a warning, not a block, for one or two copies in a big test set", () => {
    const report = scanIntegrity(asInput(withExactDuplicates(clean(2000), 2)));
    expect(find(report, "S1:features")!.severity).toBe("warning");
    expect(report.score).toBeGreaterThan(49);
  });

  it("does not count rows that differ in a feature, and finds nothing when there is no split", () => {
    const report = scanIntegrity(asInput(clean(), { splitColumn: null }));
    expect(ids(report)).not.toContain("S1:features");
    expect(report.context.splitSource).toBe("none");
    expect(report.notes.some((n) => n.check === "S1" && n.note.includes("no split"))).toBe(true);
  });
});

describe("S2, near copies between parts (the deep scan)", () => {
  it("finds rows that differ by case, spaces and a digit past the sixth, which S1 does not", () => {
    const table = withNearDuplicates(clean(), 30);
    const shallow = scanIntegrity(asInput(table));
    expect(ids(shallow)).not.toContain("S1:features");
    const deep = scanIntegrity(asInput(table), { deep: true });
    const s2 = find(deep, "S2:near")!;
    expect(s2.severity).toBe("blocking");
    expect(s2.measure.affectedRows).toBe(30);
    expect(new Set(s2.evidence.rows)).toEqual(new Set(table.planted));
  });

  it("finds texts changed by a word, and not texts that are only about the same thing", () => {
    const table = withNearTexts(texts(400), 20);
    const report = scanIntegrity({ headers: table.headers, records: table.records, target: "label" }, { deep: true });
    const s2 = find(report, "S2:near")!;
    expect(s2.severity).toBe("blocking");
    expect(s2.measure.affectedRows).toBe(20);
    expect(new Set(s2.evidence.rows)).toEqual(new Set(table.planted));
    // different texts: no false alarm
    const none = scanIntegrity({ headers: texts(400).headers, records: texts(400).records, target: "label" }, { deep: true });
    expect(ids(none)).not.toContain("S2:near");
  });
});

describe("S3, a group in more than one part", () => {
  it("blocks a declared group with rows in training and test, and names the groups", () => {
    const table = withPatients(clean(), true, 25);
    const report = scanIntegrity(asInput(table, { groupColumns: ["patient_id"] }));
    const s3 = find(report, "S3:patient_id")!;
    expect(s3.severity).toBe("blocking");
    expect(s3.measure.affectedRows).toBeGreaterThanOrEqual(25);
    expect(s3.evidence.values!.length).toBeGreaterThan(0);
    expect(s3.fixes[0]).toMatchObject({ kind: "resplit", mode: "grouped", column: "patient_id" });
  });

  it("warns, and offers to make it a group, when the column only looks like one", () => {
    const report = scanIntegrity(asInput(withPatients(clean(), true, 25)));
    const s3 = find(report, "S3:patient_id")!;
    expect(s3.severity).toBe("warning");
    expect(s3.fixes.map((f) => f.kind)).toContain("role");
    expect(report.context.groups).toEqual([{ column: "patient_id", declared: false }]);
  });

  it("says nothing when every patient is in one part", () => {
    const report = scanIntegrity(asInput(withPatients(clean(), false), { groupColumns: ["patient_id"] }));
    expect(ids(report)).not.toContain("S3:patient_id");
  });
});

describe("S4, held-out rows older than training rows", () => {
  it("warns when the held-out rows are systematically older, and blocks when the data is ordered in time", () => {
    const table = withDates(clean(), true);
    const warned = scanIntegrity(asInput(table, { timeColumn: "seen" }));
    expect(find(warned, "S4:seen")!.severity).toBe("warning");
    const blocked = scanIntegrity(asInput(table, { timeColumn: "seen", timeOrdered: true }));
    expect(find(blocked, "S4:seen")!.severity).toBe("blocking");
    expect(blocked.score).toBeLessThanOrEqual(49);
    expect(find(blocked, "S4:seen")!.fixes[0]).toMatchObject({ kind: "resplit", mode: "time", column: "seen" });
  });

  it("says nothing when the held-out rows are the newest, or when no column is a time", () => {
    expect(ids(scanIntegrity(asInput(withDates(clean(), false), { timeColumn: "seen", timeOrdered: true })))).not.toContain("S4:seen");
    const none = scanIntegrity(asInput(withDates(clean(), true)));
    expect(ids(none)).not.toContain("S4:seen");
    expect(none.notes.some((n) => n.check === "S4")).toBe(true);
  });

  it("does not mistake a random split of a table with dates for a leak", () => {
    const table = clean();
    const random = ((s) => () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296))(9);
    const dated = table.records.map((r) => ({ ...r, seen: new Date(Date.UTC(2024, 0, 1) + Math.floor(random() * 300) * 86400000).toISOString().slice(0, 10) }));
    expect(ids(scanIntegrity({ ...asInput(table), headers: [...table.headers, "seen"], records: dated, timeColumn: "seen" }))).not.toContain("S4:seen");
  });
});

describe("S5 and S6, classes and sizes", () => {
  it("blocks a class that only the test rows have", () => {
    const table = withUnseenClass(clean(), 6);
    const s5 = find(scanIntegrity(asInput(table)), "S5:absent")!;
    expect(s5.severity).toBe("blocking");
    expect(s5.evidence.values).toEqual(["maybe"]);
    expect(new Set(s5.evidence.rows)).toEqual(new Set(table.planted));
  });

  it("warns about a part that is too small and a class a part lacks", () => {
    const table = clean(600);
    const tiny = table.records.map((r, i) => (r.split === "test" && i % 9 !== 0 ? { ...r, split: "train" } : r));
    const report = scanIntegrity(asInput({ ...table, records: tiny }));
    expect(find(report, "S6:small:test")!.severity).toBe("warning");
    const noEval = scanIntegrity(asInput({ ...table, records: table.records.map((r) => ({ ...r, split: "train" })) }));
    expect(find(noEval, "S6:no-eval")!.severity).toBe("warning");
    const noTrain = scanIntegrity(asInput({ ...table, records: table.records.map((r) => ({ ...r, split: "test" })) }));
    expect(find(noTrain, "S6:no-train")!.severity).toBe("blocking");
  });
});

describe("S7, a part that does not look like the others", () => {
  it("notes a feature whose test values are not the training values, as on a file split in the order it came", () => {
    const table = sortedAndSplitInOrder(clean(600));
    // sorted by label: x1 differs strongly between the first (no) and last (yes) rows
    const report = scanIntegrity(asInput(table), { deep: true });
    expect(find(report, "S7:shift")!.evidence.columns).toContain("x1");
    expect(ids(scanIntegrity(asInput(clean()), { deep: true }))).not.toContain("S7:shift");
  });
});

describe("T1, one feature predicts the target", () => {
  it("blocks a feature that is the label plus a little noise, on training and on test", () => {
    const report = scanIntegrity(asInput(withLeakyFeature(clean(), 0.05)));
    const t1 = find(report, "T1:score")!;
    expect(t1.severity).toBe("blocking");
    expect(t1.measure.score).toBeGreaterThan(0.99);
    expect(t1.fixes[0]).toMatchObject({ kind: "role", column: "score", role: "ignore" });
    expect(report.score).toBeLessThanOrEqual(49);
  });

  it("warns about one that predicts well and not perfectly, and ignores the informative feature a clean table has", () => {
    const report = scanIntegrity(asInput(withLeakyFeature(clean(), 0.37)));
    expect(find(report, "T1:score")!.severity).toBe("warning");
    expect(ids(scanIntegrity(asInput(clean())))).not.toContain("T1:x1");
  });

  it("finds a category that decides a multi-class target, and not an id that happens to be unique", () => {
    const table = clean(600);
    const classes = ["a", "b", "c", "d"];
    const records = table.records.map((r, i) => ({ ...r, label: classes[i % 4], leak: `k${i % 4}`, serial: `row-${i}` }));
    const report = scanIntegrity({ headers: [...table.headers, "leak", "serial"], records, target: "label" });
    expect(find(report, "T1:leak")!.severity).toBe("blocking");
    expect(ids(report)).not.toContain("T1:serial");
  });

  it("finds it in a regression too, by correlation, and not in a feature that is only informative", () => {
    const table = regression();
    const leaky = table.records.map((r) => ({ ...r, y_scaled: Number(r.y) * 2 + 0.01 * Number(r.x2) }));
    const report = scanIntegrity({ headers: [...table.headers, "y_scaled"], records: leaky, target: "y" });
    expect(find(report, "T1:y_scaled")!.severity).toBe("blocking");
    expect(ids(report)).not.toContain("T1:x1");
  });

  it("does not call a feature perfect when the target is nearly all one class (the majority is already right)", () => {
    const table = clean(600);
    const records = table.records.map((r, i) => ({ ...r, label: i % 100 === 0 ? "rare" : "common", other: i % 2 }));
    expect(bad(scanIntegrity({ headers: [...table.headers, "other"], records, target: "label" }))).toEqual(expect.not.arrayContaining([expect.objectContaining({ check: "T1" })]));
  });
});

describe("T2, the order or an id predicts the target", () => {
  it("notes that the order of a file sorted by label predicts it", () => {
    const report = scanIntegrity(asInput(sortedByLabel(clean(600))));
    expect(find(report, "T2:the order of the rows")).toMatchObject({ check: "T2", severity: "warning" });
  });
  it("is silent when the order is unrelated to the label", () => {
    expect(ids(scanIntegrity(asInput(clean())))).not.toContain("T2:the order of the rows");
  });
});

describe("T3, the target copied", () => {
  it("blocks a renamed copy and a column that is one class against the rest", () => {
    const report = scanIntegrity(asInput(withTargetCopies(clean())));
    expect(find(report, "T3:outcome")!.severity).toBe("blocking");
    expect(find(report, "T3:is_yes")!.severity).toBe("blocking");
    expect(ids(scanIntegrity(asInput(clean()))).filter((id) => id.startsWith("T3"))).toEqual([]);
  });
});

describe("T4, a name that sounds like the outcome", () => {
  it("adds the question to a feature that predicts the target and is named like one", () => {
    const table = withLeakyFeature(clean(), 0.1, "refund_amount");
    const report = scanIntegrity(asInput(table));
    expect(find(report, "T4:refund_amount")!.severity).toBe("warning");
    expect(find(report, "T4:refund_amount")!.points).toBe(0);
    expect(ids(scanIntegrity(asInput(withLeakyFeature(clean(), 0.1, "quantity")))).includes("T4:quantity")).toBe(false);
  });
});

describe("L1 to L4, labels", () => {
  it("finds rows with the same features and different labels", () => {
    const table = withConflicts(clean(), 12);
    const l1 = find(scanIntegrity(asInput(table)), "L1:conflicts")!;
    expect(l1.measure.affectedRows).toBe(24);
    expect(new Set(l1.evidence.rows)).toEqual(new Set(table.planted));
    expect(l1.fixes[0].kind).toBe("review");
  });

  it("finds a share of the flipped labels among the neighbours' suspects, ranked, and calls them suspects", () => {
    const table = withLabelNoise(clean(1200, 8, 0), 0.03);
    const report = scanIntegrity(asInput(table), { deep: true });
    const l2 = find(report, "L2:neighbours");
    expect(l2).toBeDefined();
    expect(l2!.severity).toBe("info");
    expect(l2!.why).toContain("suspects, not errors");
    // the rows it lists are mostly rows that were flipped, far above the 3% base rate
    const planted = new Set(table.planted);
    const listed = l2!.evidence.rows!;
    const hits = listed.filter((row) => planted.has(row)).length;
    expect(hits / listed.length).toBeGreaterThan(0.5);
  });

  it("notes a rare class, and rows with no label", () => {
    const table = clean(600);
    const records = table.records.map((r, i) => ({ ...r, label: i < 5 ? "rare" : r.label }));
    expect(find(scanIntegrity(asInput({ ...table, records })), "L3:imbalance")!.severity).toBe("info");
    const missing = table.records.map((r, i) => (i < 7 ? { ...r, label: "" } : r));
    const l4 = find(scanIntegrity(asInput({ ...table, records: missing })), "L4:missing")!;
    expect(l4.severity).toBe("warning");
    expect(l4.measure.affectedRows).toBe(7);
  });
});

describe("Q1 and Q2, columns that carry nothing", () => {
  it("notes a constant feature and a mostly empty one", () => {
    const table = clean(300);
    const records = table.records.map((r, i) => ({ ...r, flat: "same", sparse: i % 10 === 0 ? 1 : null }));
    const report = scanIntegrity({ headers: [...table.headers, "flat", "sparse"], records, target: "label" });
    expect(find(report, "Q1:flat")!.severity).toBe("info");
    expect(find(report, "Q2:sparse")!.severity).toBe("info");
  });
});
