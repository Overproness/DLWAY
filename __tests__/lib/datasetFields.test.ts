import { describe, it, expect } from "vitest";
import { binExpression, binPreview, binsByCount, checkField, fieldExpression, fieldsAsCalculated, groupExpression, inSavedOrder, isDatasetFieldId, fieldIdOf, datasetFieldId } from "../../lib/formula/datasetFields";
import { evaluateCalculatedField } from "../../lib/formula/engine";
import { binLabelFor } from "../../lib/formula/binning";
import type { DatasetBinField, DatasetGroupField } from "../../lib/dataHub/model/types";

const group = (over: Partial<DatasetGroupField> = {}): DatasetGroupField => ({
  id: "g1",
  kind: "group",
  name: "Tier",
  source: "plan",
  groups: [
    { label: "Entry", values: ["Basic", "Starter"] },
    { label: "Paid", values: ["Pro"] },
  ],
  rest: "keep",
  ...over,
});
const bin = (over: Partial<DatasetBinField> = {}): DatasetBinField => ({ id: "b1", kind: "bin", name: "tenure (bins)", source: "tenure", size: 6, start: null, style: "auto", ...over });
const run = (expression: string, row: Record<string, unknown>) => evaluateCalculatedField(expression, row);

describe("a group saved on a dataset", () => {
  it("gives each picked value its group's label and leaves the rest as they are", () => {
    const expression = groupExpression(group());
    expect(run(expression, { plan: "Basic" })).toBe("Entry");
    expect(run(expression, { plan: "Starter" })).toBe("Entry");
    expect(run(expression, { plan: "Pro" })).toBe("Paid");
    expect(run(expression, { plan: "Team" })).toBe("Team");
    expect(run(expression, { plan: null })).toBeNull();
  });

  it("or puts the rest under one label, keeping an empty cell empty", () => {
    const expression = groupExpression(group({ rest: "other", otherLabel: "Everything else" }));
    expect(run(expression, { plan: "Team" })).toBe("Everything else");
    expect(run(expression, { plan: "Basic" })).toBe("Entry");
    expect(run(expression, { plan: "" })).toBeNull();
    expect(run(groupExpression(group({ rest: "other" })), { plan: "x" })).toBe("Other");
  });

  it("writes values with quotes and backslashes so they match exactly", () => {
    const tricky = group({ groups: [{ label: 'The "best"', values: ['say "hi"', "back\\slash"] }] });
    const expression = groupExpression(tricky);
    expect(run(expression, { plan: 'say "hi"' })).toBe('The "best"');
    expect(run(expression, { plan: "back\\slash" })).toBe('The "best"');
    expect(run(expression, { plan: "other" })).toBe("other");
  });

  it("matches numbers by value, as a picked 1 matches the number 1.0", () => {
    const expression = groupExpression(group({ source: "n", groups: [{ label: "One", values: ["1"] }] }));
    expect(run(expression, { n: 1 })).toBe("One");
    expect(run(expression, { n: 1.0 })).toBe("One");
    expect(run(expression, { n: 2 })).toBe(2);
  });

  it("with no group picked, is the column itself or a single label", () => {
    expect(groupExpression(group({ groups: [] }))).toBe("[plan]");
    expect(groupExpression(group({ groups: [], rest: "other", otherLabel: "All" }))).toBe('"All"');
  });
});

describe("a bin saved on a dataset", () => {
  it("is the BIN formula, with a start and a label style only when they differ from the default", () => {
    expect(binExpression("tenure", 6, null, "auto")).toBe("BIN([tenure], 6)");
    expect(binExpression("tenure", 6, 3, "auto")).toBe("BIN([tenure], 6, 3)");
    expect(binExpression("tenure", 6, null, "to")).toBe('BIN([tenure], 6, 0, "to")');
    expect(fieldExpression(bin())).toBe("BIN([tenure], 6)");
  });

  it("gives the labels the Bin tool gives", () => {
    const expression = fieldExpression(bin());
    for (const value of [0, 5, 6, 11, 12, 71, -1]) expect(run(expression, { tenure: value })).toBe(binLabelFor(value, 6, 0, "auto"));
    expect(run(expression, { tenure: 7 })).toBe("6–11");
    expect(run(expression, { tenure: null })).toBeNull();
  });

  it("by number of bins puts the smallest value first and the largest in the last bin", () => {
    const { size, start, last } = binsByCount(0, 72, 6)!;
    const expression = binExpression("x", size, start, "auto", last);
    expect(expression).toBe('BIN([x], 12, 0, "auto", 72)');
    const labels = [0, 12, 24, 36, 48, 60, 72].map((x) => String(run(expression, { x })));
    expect(new Set(labels).size).toBe(6);
    expect(labels[0]).not.toBe(labels[1]);
    expect(labels[5]).toBe(labels[6]);
    expect(binsByCount(5, 5, 3)).toBeNull();
    expect(binsByCount(0, 10, 0)).toBeNull();
  });

  it("previews the bins with how many values are in each, in order, and the empty ones apart", () => {
    const preview = binPreview([0, 1, 7, 8, 13, 30, null, "x", ""], 6, null, "auto");
    expect(preview.bins).toEqual([
      { label: "0–5", count: 2 },
      { label: "6–11", count: 2 },
      { label: "12–17", count: 1 },
      { label: "30–35", count: 1 },
    ]);
    expect(preview.blanks).toBe(3);
    expect(binPreview([], 6, null, "auto").bins).toEqual([]);
    expect(binPreview([1], 0, null, "auto").bins).toEqual([]);
  });
});

describe("saving a field", () => {
  const columns = ["plan", "tenure", "churn"];

  it("needs a name that is not a column, a measure or another field, and a column to read", () => {
    expect(checkField(bin({ name: "" }), columns, [])).toEqual({ ok: false, message: "Name the field." });
    expect(checkField(bin({ name: "plan" }), columns, [])).toMatchObject({ ok: false, message: expect.stringContaining("already has a column called plan") });
    expect(checkField(bin({ name: "Rate" }), columns, ["rate"])).toMatchObject({ ok: false, message: expect.stringContaining("already a field or measure") });
    expect(checkField(bin({ source: "nope" }), columns, [])).toMatchObject({ ok: false, message: "The dataset has no column called nope." });
    expect(checkField(bin(), columns, [])).toEqual({ ok: true });
  });

  it("needs a size above 0 for a bin", () => {
    expect(checkField(bin({ size: 0 }), columns, [])).toMatchObject({ ok: false });
    expect(checkField(bin({ size: Number.NaN }), columns, [])).toMatchObject({ ok: false });
    expect(checkField(bin({ start: Number.POSITIVE_INFINITY }), columns, [])).toMatchObject({ ok: false });
  });

  it("needs named groups with values, each value in one group", () => {
    expect(checkField(group({ groups: [] }), columns, [])).toMatchObject({ ok: false, message: "Add at least one group." });
    expect(checkField(group({ groups: [{ label: " ", values: ["a"] }] }), columns, [])).toMatchObject({ ok: false, message: "Every group needs a name." });
    expect(checkField(group({ groups: [{ label: "A", values: ["a"] }, { label: "a", values: ["b"] }] }), columns, [])).toMatchObject({ ok: false, message: "Two groups have the same name." });
    expect(checkField(group({ groups: [{ label: "A", values: [] }] }), columns, [])).toMatchObject({ ok: false, message: "Every group needs at least one value." });
    expect(checkField(group({ groups: [{ label: "A", values: ["x"] }, { label: "B", values: ["x"] }] }), columns, [])).toMatchObject({ ok: false, message: "“x” is in more than one group." });
    expect(checkField(group(), columns, [])).toEqual({ ok: true });
  });
});

describe("how the dashboard and Profile read them", () => {
  it("shows each as a calculated dimension on its dataset, under an id that says where it lives", () => {
    const fields = fieldsAsCalculated("d1", [bin(), group()]);
    expect(fields).toEqual([
      { id: "dataset-field:b1", name: "tenure (bins)", expression: "BIN([tenure], 6)", resultType: "dimension", datasetId: "d1" },
      expect.objectContaining({ id: "dataset-field:g1", resultType: "dimension", datasetId: "d1" }),
    ]);
    expect(isDatasetFieldId(datasetFieldId("x"))).toBe(true);
    expect(isDatasetFieldId("__calc_x")).toBe(false);
    expect(fieldIdOf(datasetFieldId("x"))).toBe("x");
    expect(fieldsAsCalculated("d1", undefined)).toEqual([]);
  });

  it("lists values in the order saved for a column, the others after, in their own order", () => {
    expect(inSavedOrder(["High", "Low", "Medium", "Other", "Extra"], ["Low", "Medium", "High"])).toEqual(["Low", "Medium", "High", "Other", "Extra"]);
    expect(inSavedOrder(["b", "a"], undefined)).toEqual(["b", "a"]);
    expect(inSavedOrder(["b", "a"], [])).toEqual(["b", "a"]);
  });
});
