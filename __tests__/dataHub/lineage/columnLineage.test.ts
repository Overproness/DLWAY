import { describe, it, expect } from "vitest";
import "../../../lib/ml/preprocessing/transforms"; // populates the transform registry
import { buildColumnLineage, traceColumn, traceRecipe, type LineageVersionInput } from "../../../lib/dataHub/lineage/columnLineage";
import type { ColumnType, PipelineStep } from "../../../lib/ml/preprocessing/types";

const cols = (...names: string[]) => names.map((name) => ({ name, type: (name === "age" || name === "fare" ? "float64" : "string") as ColumnType }));
const step = (id: string, transformId: string, params: Record<string, unknown>, label?: string): PipelineStep => ({ id, transformId, params, enabled: true, label });

describe("traceRecipe", () => {
  it("follows renames, in-place changes, drops and formula-derived columns", () => {
    const trace = traceRecipe(
      [
        step("s1", "rename-column", { renames: [{ oldName: "fare", newName: "price" }] }, "rename fare"),
        step("s2", "impute-constant", { fillValue: "0", columns: ["age"] }, "fill age"),
        step("s3", "derive-column", { outputName: "price_per_year", formulaExpression: "price / age" }, "derive"),
        step("s4", "column-select", { action: "remove", columns: ["cabin"] }, "drop cabin"),
      ],
      cols("name", "age", "fare", "cabin"),
    );

    expect(trace.outputColumns).toEqual(["name", "age", "price", "price_per_year"]);
    expect(trace.sources.price).toEqual(["fare"]);
    expect(trace.touches.price.map((t) => t.effect)).toEqual(["renamed"]);
    expect(trace.touches.age.map((t) => t.label)).toEqual(["fill age"]);
    expect(trace.sources.price_per_year.sort()).toEqual(["age", "fare"]);
    expect(trace.touches.name).toEqual([]);
    expect(trace.dropped.map((d) => [d.column, d.label])).toEqual([["cabin", "drop cabin"]]);
    expect(trace.opaqueStepIds).toEqual([]);
  });

  it("marks steps it can't run as approximate and code steps' new columns as opaque", () => {
    const trace = traceRecipe([step("s1", "custom-code", { code: "df" })], cols("a", "b"), () => [...cols("a", "b"), { name: "c", type: "string" }]);
    expect(trace.sources.c.sort()).toEqual(["a", "b"]);
    expect(trace.opaqueStepIds).toEqual(["s1"]);

    const approx = traceRecipe([step("s1", "rename-column", { renames: [{ oldName: "a", newName: "z" }] })], cols("a"), () => null);
    expect(approx.outputColumns).toEqual(["z"]);
    expect(approx.approximateStepIds).toEqual(["s1"]);
  });
});

describe("buildColumnLineage", () => {
  const versions: LineageVersionInput[] = [
    { id: "v1", versionNumber: 1, label: "upload", parentVersionId: null, columns: cols("name", "color", "fare") },
    {
      id: "v2",
      versionNumber: 2,
      label: "clean",
      parentVersionId: "v1",
      columns: cols("name", "fare", "color_blue", "color_red"),
      recipe: { name: "clean-v2", baseVersionId: "v1", steps: [step("s1", "one-hot-encode", { columns: ["color"], handleUnknown: "all-zeros", dropFirst: false }, "encode color")] },
    },
    { id: "v3", versionNumber: 3, label: "re-upload", parentVersionId: "v2", columns: cols("name", "fare", "color_red") },
  ];

  it("links one-hot outputs back to their source column and name-matches a re-upload", () => {
    const lineage = buildColumnLineage(versions);
    const intoV2 = lineage.links.filter((l) => l.toVersionId === "v2");
    expect(intoV2.find((l) => l.toColumn === "color_red")).toMatchObject({ fromColumn: "color", kind: "derived" });
    expect(intoV2.find((l) => l.toColumn === "fare")).toMatchObject({ fromColumn: "fare", kind: "passthrough" });
    expect(lineage.dropped).toEqual([]); // color became dummies, it wasn't lost
    expect(lineage.links.filter((l) => l.toVersionId === "v3").every((l) => l.kind === "name-match")).toBe(true);
  });

  it("traces one column through every version, both ways", () => {
    const lineage = buildColumnLineage(versions);
    const down = traceColumn(lineage, "v1", "color", "down");
    expect([...down.columns].sort()).toEqual(["v1::color", "v2::color_blue", "v2::color_red", "v3::color_red"]);
    const up = traceColumn(lineage, "v3", "color_red", "up");
    expect(up.columns.has("v1::color")).toBe(true);
  });
});
