// The score and the scan's context: the bands, the cap a blocking problem puts on the score, what a split column may look like, the split a scan simulates, and a small benchmark: how often a
// clean table is called unclean (it must not be), and how many of the planted problems are found at several sizes.

import { describe, expect, it } from "vitest";
import { partOf, resolveContext } from "../../../lib/dataHub/integrity/context";
import { BLOCKING_CAP, BANDS, CATEGORY_CAP, pointsFor, scoreOf } from "../../../lib/dataHub/integrity/score";
import { blockingOf, scanIntegrity } from "../../../lib/dataHub/integrity/scan";
import type { IntegrityFinding } from "../../../lib/dataHub/integrity/types";
import { assignSplit } from "../../../lib/portable/data/split";
import { asInput, clean, withExactDuplicates, withLeakyFeature, withPatients } from "./fixtures";

function finding(over: Partial<IntegrityFinding> & Pick<IntegrityFinding, "severity" | "category">): IntegrityFinding {
  return { id: "x", check: "S1", title: "t", why: "w", measure: { affectedRows: 1, share: 0.05 }, evidence: { limit: 0 }, fixes: [], points: 0, ...over };
}

describe("the score", () => {
  it("is 100 with nothing found, and takes more for a larger share of the rows and a worse severity", () => {
    expect(scoreOf([]).score).toBe(100);
    const at = (severity: IntegrityFinding["severity"], share: number) => pointsFor({ ...finding({ severity, category: "split" }), measure: { affectedRows: 1, share } });
    expect(at("blocking", 0.001)).toBeGreaterThanOrEqual(30);
    expect(at("blocking", 1)).toBe(50);
    expect(at("warning", 0.001)).toBeGreaterThanOrEqual(5);
    expect(at("warning", 1)).toBe(15);
    expect(at("info", 1)).toBeLessThanOrEqual(2);
    expect(at("blocking", 0.05)).toBeGreaterThan(at("warning", 0.05));
    expect(at("warning", 0.05)).toBeGreaterThan(at("info", 0.05));
    expect(at("warning", 0.2)).toBeGreaterThan(at("warning", 0.01));
  });

  it("caps what a category can take off, so many small findings do not zero the score", () => {
    const many = Array.from({ length: 30 }, () => finding({ severity: "warning", category: "quality", points: 15 }));
    expect(scoreOf(many).score).toBe(100 - CATEGORY_CAP.quality);
  });

  it("puts any blocking finding under 50, whatever else is right, and names the band", () => {
    const one = scoreOf([finding({ severity: "blocking", category: "labels", points: 30 })]);
    expect(one.score).toBeLessThanOrEqual(BLOCKING_CAP);
    expect(one.band).toBe("untrusted");
    expect(one.headline).toBe("Results from this split can't be trusted yet.");
    expect(scoreOf([finding({ severity: "warning", category: "split", points: 20 })]).band).toBe("usable");
    expect(scoreOf([finding({ severity: "warning", category: "split", points: 45 }), finding({ severity: "warning", category: "leakage", points: 5 })]).band).toBe("optimistic");
    expect(BANDS.map((b) => b.min)).toEqual([90, 70, 50, 0]);
  });

  it("has a subscore for each category, from what was taken in it", () => {
    const sub = scoreOf([finding({ severity: "warning", category: "leakage", points: 12 }), finding({ severity: "info", category: "quality", points: 1 })]).subscores;
    expect(sub).toEqual({ split: 100, leakage: 88, labels: 100, quality: 99 });
  });
});

describe("the context", () => {
  it("reads a part however a split column writes it", () => {
    expect(["train", "Training", "TRN"].map(partOf)).toEqual(["train", "train", "train"]);
    expect(["val", "valid", "Validation", "dev"].map(partOf)).toEqual(Array(4).fill("validation"));
    expect(["test", "Holdout", "held-out"].map(partOf)).toEqual(Array(3).fill("test"));
    expect(partOf("fold 3")).toBeNull();
  });

  it("finds the split column by its name and its values, and not a column that is only named like one", () => {
    const table = clean(100);
    expect(resolveContext(asInput(table)).splitColumn).toBe("split");
    const renamed = { headers: ["a", "label", "Fold"], records: table.records.map((r) => ({ a: r.x1, label: r.label, Fold: r.split })), target: "label" };
    expect(resolveContext(renamed).splitColumn).toBe("Fold");
    const notOne = { headers: ["a", "label", "set"], records: table.records.map((r) => ({ a: r.x1, label: r.label, set: "alpha" })), target: "label" };
    expect(resolveContext(notOne).splitColumn).toBeNull();
    expect(resolveContext(asInput(table, { splitColumn: null })).splitSource).toBe("none");
  });

  it("simulates the split the Builder would make, with the Builder's own function and seed", () => {
    const table = clean(300);
    const noSplit = { headers: ["id", "x1", "x2", "colour", "label"], records: table.records.map(({ split: _s, ...rest }) => rest), target: "label", idColumns: ["id"] };
    const context = resolveContext({ ...noSplit, simulate: { seed: 42 } });
    expect(context.splitSource).toBe("simulated");
    const labels = assignSplit({ records: noSplit.records, headers: noSplit.headers, holdOutColumn: "label", image: false, seed: 42 });
    expect(context.part).toEqual(labels.map((l) => (l === "excluded" ? null : l)));
    expect(context.part.filter((p) => p === "validation").length).toBeGreaterThan(40);
    expect(resolveContext({ ...noSplit, simulate: { seed: 7 } }).part).not.toEqual(context.part);
  });

  it("takes the features to be every column but the target, the split, and the ids, and reads the task from the target", () => {
    const context = resolveContext(asInput(clean(200)));
    expect(context.features).toEqual(["x1", "x2", "colour"]);
    expect(context.task).toBe("classification");
    expect(resolveContext({ headers: ["x", "y"], records: Array.from({ length: 80 }, (_, i) => ({ x: i, y: i * 1.37 })), target: "y" }).task).toBe("regression");
    expect(resolveContext({ headers: ["x", "y"], records: Array.from({ length: 80 }, (_, i) => ({ x: i, y: i % 3 })), target: "y" }).task).toBe("classification");
  });

  it("takes a column that names a patient or a customer and repeats to be a suspected group, and a plain id not to be one", () => {
    const context = resolveContext(asInput(withPatients(clean(200), false)));
    expect(context.groups).toEqual([{ column: "patient_id", declared: false }]);
  });
});

describe("benchmark: planted problems at several sizes", () => {
  it("never calls a clean table unclean, across sizes and seeds (the false-alarm rate must be zero here)", () => {
    for (const [n, seed] of [[300, 1], [300, 2], [1000, 3], [1000, 4], [3000, 5], [3000, 6], [600, 7], [600, 8]] as const) {
      const report = scanIntegrity(asInput(clean(n, seed)), { deep: true });
      const noisy = report.findings.filter((f) => f.severity !== "info");
      expect(noisy, `n=${n} seed=${seed}: ${noisy.map((f) => f.title).join("; ")}`).toEqual([]);
      expect(report.score).toBeGreaterThanOrEqual(95);
    }
  });

  it("finds every planted leak, group overlap and copy across sizes", () => {
    for (const n of [400, 1500, 5000]) {
      const copies = scanIntegrity(asInput(withExactDuplicates(clean(n, 3), Math.max(10, Math.round(n * 0.03)))));
      expect(blockingOf(copies).map((f) => f.check), `copies n=${n}`).toContain("S1");
      const leak = scanIntegrity(asInput(withLeakyFeature(clean(n, 3), 0.05)));
      expect(blockingOf(leak).map((f) => f.check), `leak n=${n}`).toContain("T1");
      const groups = scanIntegrity(asInput(withPatients(clean(n, 3), true, Math.max(10, Math.round(n * 0.04))), { groupColumns: ["patient_id"] }));
      expect(blockingOf(groups).map((f) => f.check), `groups n=${n}`).toContain("S3");
    }
  });
});
