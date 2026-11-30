// The scan as the Model Builder asks for it: the target and task come from the Output node, the features are the ones the generated code reads, the saved roles are respected, and the
// run's record carries a summary of what was found.

import { describe, expect, it } from "vitest";
import type { BuilderNodeData } from "../../../components/studio/builder/types";
import { DEEP_ROW_LIMIT, IN_PAGE_ROW_LIMIT, integrityInputForBuilder, summaryOf } from "../../../lib/dataHub/integrity/builder";
import { scanIntegrity } from "../../../lib/dataHub/integrity/scan";
import { clean, withExactDuplicates, withLeakyFeature, withPatients } from "./fixtures";

const nodes = (config: Record<string, string | number>): BuilderNodeData[] => [
  { id: "in", type: "input", x: 0, y: 0, config: { shape: 3 } },
  { id: "d", type: "dense", x: 0, y: 0, config: { units: 4 } },
  { id: "out", type: "output", x: 0, y: 0, config },
];

describe("integrityInputForBuilder", () => {
  it("reads the target and task from the Output node, and the features as the generated code does (no target, no split column)", () => {
    const table = clean(300);
    const input = integrityInputForBuilder({ headers: table.headers, records: table.records, nodes: nodes({ targetColumn: "label", taskType: "classification" }) })!;
    expect(input.target).toBe("label");
    expect(input.task).toBe("classification");
    expect(input.features).toEqual(["id", "x1", "x2", "colour"]);
    expect(input.simulate).toEqual({ seed: 42 });
    expect(integrityInputForBuilder({ headers: table.headers, records: table.records, nodes: nodes({ targetColumn: "label", taskType: "regression" }) })!.task).toBe("regression");
    expect(integrityInputForBuilder({ headers: table.headers, records: table.records, nodes: nodes({}) })).toBeNull();
    expect(integrityInputForBuilder({ headers: table.headers, records: table.records, nodes: nodes({ targetColumn: "nope" }) })).toBeNull();
  });

  it("does not scan a picture dataset's folder, path and size columns as features: the model reads the pixels, and the label is made from the folder", () => {
    const headers = ["sample_id", "media_ref", "path", "folder", "width", "height", "label"];
    const classes = ["cat", "dog", "bird"];
    const records = Array.from({ length: 150 }, (_, i) => ({ sample_id: `s${i}`, media_ref: `m${i}`, path: `${classes[i % 3]}/${i}.png`, folder: classes[i % 3], width: 16, height: 16, label: classes[i % 3] }));
    const input = integrityInputForBuilder({ headers, records, nodes: nodes({ targetColumn: "label", taskType: "classification" }) })!;
    expect(input.features).toEqual([]);
    expect(input.idColumns).toEqual(["sample_id", "media_ref"]);
    // so the folder is not reported as the answer
    const report = scanIntegrity(input);
    expect(report.findings.filter((f) => f.severity === "blocking")).toEqual([]);
  });

  it("uses the run's seed for the split it simulates, and the saved roles for ids, groups, times and columns to ignore", () => {
    const table = withPatients(clean(300), true);
    const mlSchema = { updatedAt: 0, roles: [{ name: "id", role: "id" as const }, { name: "patient_id", role: "group" as const }, { name: "colour", role: "ignore" as const }] };
    const input = integrityInputForBuilder({ headers: table.headers, records: table.records, mlSchema, nodes: nodes({ targetColumn: "label", taskType: "classification" }), seed: 7 })!;
    expect(input).toMatchObject({ idColumns: ["id"], groupColumns: ["patient_id"], ignoreColumns: ["colour"], simulate: { seed: 7 } });
    expect(input.features).not.toContain("colour");
  });

  it("finds, through the Builder's own input, a leak and copies in a table that has its own split column", () => {
    const table = withExactDuplicates(withLeakyFeature(clean(600), 0.05), 25);
    const input = integrityInputForBuilder({ headers: table.headers, records: table.records, nodes: nodes({ targetColumn: "label", taskType: "classification" }) })!;
    const report = scanIntegrity(input);
    expect(report.findings.filter((f) => f.severity === "blocking").map((f) => f.check).sort()).toEqual(["S1", "T1"]);
    expect(report.context.splitSource).toBe("column");
  });

  it("simulates the split when the table has none, and says so", () => {
    const table = clean(400);
    const records = table.records.map(({ split: _split, ...rest }) => rest);
    const headers = table.headers.filter((h) => h !== "split");
    const report = scanIntegrity(integrityInputForBuilder({ headers, records, nodes: nodes({ targetColumn: "label", taskType: "classification" }) })!);
    expect(report.context.splitSource).toBe("simulated");
    expect(report.context.parts.validation).toBeGreaterThan(50);
    expect(report.context.parts.test).toBe(0);
  });

  it("keeps the summary a run records: the score, the blocking ids, and whether the person went on", () => {
    const table = withLeakyFeature(clean(300), 0.05);
    const report = scanIntegrity(integrityInputForBuilder({ headers: table.headers, records: table.records, nodes: nodes({ targetColumn: "label", taskType: "classification" }) })!);
    expect(summaryOf(report, true)).toEqual({ revision: 1, score: report.score, band: "untrusted", splitSource: "column", blocking: ["T1:score"], trainedAnyway: true });
    expect(IN_PAGE_ROW_LIMIT).toBeGreaterThan(DEEP_ROW_LIMIT);
  });
});
