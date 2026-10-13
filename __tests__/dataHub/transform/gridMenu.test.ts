// The Transform window's right-click menu: which items a click offers, and that each one makes the step it says, checked by running the step on the table.
import { describe, it, expect } from "vitest";
import "../../../lib/ml/preprocessing/transforms";
import { transformGridMenu, type GridMenuContext } from "../../../components/studio/datahub/transform/gridMenu";
import { keepColumnsEdit, removeColumnsEdit, rowsByPositionEdit, type StepEdit } from "../../../lib/dataHub/transform/columnActions";
import { getTransform } from "../../../lib/ml/preprocessing/registry";
import { dfFromRecords, type DataFrame, type PipelineStep } from "../../../lib/ml/preprocessing/types";
import type { GridColumn, GridMenuTarget } from "../../../components/studio/grid/types";

const table = (): DataFrame =>
  dfFromRecords([
    { city: "Oslo", tenure: 3, plan: "basic" },
    { city: "Rome", tenure: 18, plan: "gold" },
    { city: "Oslo", tenure: 40, plan: "basic" },
    { city: null, tenure: 40, plan: "gold" },
    { city: "Bern", tenure: 61, plan: null },
  ]);

const column = (df: DataFrame, name: string): GridColumn => {
  const c = df.columns.find((x) => x.name === name)!;
  return { key: c.name, label: c.name, type: c.type };
};

/** What the window does with an edit: run its step on the table. */
function run(df: DataFrame, edit: StepEdit): DataFrame {
  expect(edit.kind).toBe("add");
  const add = edit as Extract<StepEdit, { kind: "add" }>;
  const result = getTransform(add.transformId)!.transform(df, add.params as never, {} as never) as { df: DataFrame } | DataFrame;
  return "df" in result ? result.df : result;
}
const values = (df: DataFrame, name: string) => df.columns.find((c) => c.name === name)!.values;

function setup(atEnd = true) {
  const df = table();
  const edits: StepEdit[] = [];
  const renames: string[] = [];
  const steps: PipelineStep[] = [];
  const ctx: GridMenuContext = { steps, df, atEnd, applyEdit: (e) => edits.push(e), startRename: (k) => renames.push(k) };
  const cell = (row: number, name: string, extra: { toRow?: number; names?: string[] } = {}): GridMenuTarget => {
    const names = extra.names ?? [name];
    const at = df.columns.map((c) => c.name);
    const columns = names.map((n) => column(df, n));
    return {
      kind: "cell",
      row,
      column: column(df, name),
      value: df.columns.find((c) => c.name === name)!.values[row] as never,
      range: { r0: row, r1: extra.toRow ?? row, c0: Math.min(...names.map((n) => at.indexOf(n))), c1: Math.max(...names.map((n) => at.indexOf(n))) },
      columns,
    };
  };
  const labels = (items: ReturnType<typeof transformGridMenu>) => items.map((i) => i.label);
  const pick = (items: ReturnType<typeof transformGridMenu>, id: string) => items.find((i) => i.id === id)!;
  return { df, edits, renames, ctx, cell, labels, pick };
}

describe("right-click on one cell", () => {
  it("offers to keep or remove the rows with that value, and does exactly that", () => {
    const { df, ctx, cell, labels, pick, edits } = setup();
    const items = transformGridMenu(cell(0, "city"), ctx);
    expect(labels(items).slice(0, 2)).toEqual(["Keep rows where city is “Oslo”", "Remove rows where city is “Oslo”"]);
    pick(items, "keep-equal").run();
    expect(values(run(df, edits[0]), "city")).toEqual(["Oslo", "Oslo"]);
    pick(items, "drop-equal").run();
    // Rows with no city are not "Oslo", so they stay (the same as unticking Oslo in the column menu).
    expect(values(run(df, edits[1]), "city")).toEqual(["Rome", null, "Bern"]);
  });

  it("offers above and below for a number, and they compare as numbers", () => {
    const { df, ctx, cell, labels, pick, edits } = setup();
    const items = transformGridMenu(cell(1, "tenure"), ctx);
    expect(labels(items)).toContain("Keep rows where tenure is above “18”");
    expect(labels(items)).toContain("Keep rows where tenure is below “18”");
    pick(items, "keep-above").run();
    pick(items, "keep-below").run();
    expect(values(run(df, edits[0]), "tenure")).toEqual([40, 40, 61]);
    expect(values(run(df, edits[1]), "tenure")).toEqual([3]);
    // Not offered for text.
    expect(labels(transformGridMenu(cell(0, "city"), ctx)).some((l) => /above|below/.test(l))).toBe(false);
  });

  it("on an empty cell offers to keep or remove the rows that are empty", () => {
    const { df, ctx, cell, labels, pick, edits } = setup();
    const items = transformGridMenu(cell(3, "city"), ctx);
    expect(labels(items).slice(0, 2)).toEqual(["Keep rows where city is empty", "Remove rows where city is empty"]);
    pick(items, "keep-empty").run();
    pick(items, "drop-empty").run();
    expect(run(df, edits[0]).rowCount).toBe(1);
    expect(values(run(df, edits[1]), "city")).toEqual(["Oslo", "Rome", "Oslo", "Bern"]);
  });

  it("cuts a long value short in the label but filters on all of it", () => {
    const long = "x".repeat(60);
    const df = dfFromRecords([{ note: long }, { note: "short" }]);
    const edits: StepEdit[] = [];
    const target: GridMenuTarget = { kind: "cell", row: 0, column: { key: "note", label: "note", type: "string" }, value: long, range: { r0: 0, r1: 0, c0: 0, c1: 0 }, columns: [{ key: "note", label: "note" }] };
    const items = transformGridMenu(target, { steps: [], df, atEnd: true, applyEdit: (e) => edits.push(e), startRename: () => {} });
    expect(items[0].label.length).toBeLessThan(60);
    items[0].run();
    expect(values(run(df, edits[0]), "note")).toEqual([long]);
  });

  it("offers the column's own actions: sort, rename, remove", () => {
    const { df, ctx, cell, labels, pick, edits, renames } = setup();
    const items = transformGridMenu(cell(0, "tenure"), ctx);
    expect(labels(items)).toEqual(expect.arrayContaining(["Sort ascending", "Sort descending", "Rename column…", "Remove other columns", "Remove column"]));
    pick(items, "sort-desc").run();
    expect(values(run(df, edits[0]), "tenure")).toEqual([61, 40, 40, 18, 3]);
    pick(items, "rename").run();
    expect(renames).toEqual(["tenure"]);
    pick(items, "remove-column").run();
    expect(run(df, edits[1]).columns.map((c) => c.name)).toEqual(["city", "plan"]);
    expect(pick(items, "remove-column").danger).toBe(true);
  });
});

describe("right-click on a block of cells", () => {
  it("in one column offers to keep or remove the rows with the values they hold", () => {
    const { df, ctx, cell, labels, pick, edits } = setup();
    // Rows 0 to 3 of plan hold basic, gold, basic, gold: two values.
    const items = transformGridMenu(cell(0, "plan", { toRow: 3 }), ctx);
    expect(labels(items).slice(0, 2)).toEqual(["Keep rows with these 2 values in plan", "Remove rows with these 2 values in plan"]);
    pick(items, "keep-values").run();
    pick(items, "drop-values").run();
    expect(run(df, edits[0]).rowCount).toBe(4);
    expect(values(run(df, edits[1]), "plan")).toEqual([null]);
  });

  it("keeps the empty rows when an empty cell is among them", () => {
    const { df, ctx, cell, pick, edits } = setup();
    // Rows 3 and 4 of plan: gold and empty.
    const items = transformGridMenu(cell(3, "plan", { toRow: 4 }), ctx);
    expect(items[0].label).toBe("Keep rows with these 1 value in plan");
    pick(items, "keep-values").run();
    expect(values(run(df, edits[0]), "plan")).toEqual(["gold", "gold", null]);
  });

  it("across columns offers to keep only them or remove them", () => {
    const { df, ctx, cell, labels, pick, edits } = setup();
    const items = transformGridMenu(cell(0, "city", { toRow: 2, names: ["city", "tenure"] }), ctx);
    expect(labels(items)).toEqual(["Keep only these 2 columns", "Remove these 2 columns"]);
    pick(items, "keep-columns").run();
    pick(items, "remove-columns").run();
    expect(run(df, edits[0]).columns.map((c) => c.name)).toEqual(["city", "tenure"]);
    expect(run(df, edits[1]).columns.map((c) => c.name)).toEqual(["plan"]);
  });
});

describe("right-click on a column header", () => {
  it("offers the column's actions, and dropping the rows that have no value in it", () => {
    const { df, ctx, labels, pick, edits, renames } = setup();
    const items = transformGridMenu({ kind: "column", column: column(df, "city") }, ctx);
    // (Without a way to add tools the menu has only the edits it can make on its own: the other types a column can be changed to, and removing the rest.)
    expect(labels(items)).toEqual(["Sort ascending", "Sort descending", "Rename column…", "Whole number", "Decimal number", "True / False", "Date", "Remove other columns", "Remove column", "Remove rows with no city"]);
    pick(items, "drop-empty").run();
    expect(values(run(df, edits[0]), "city")).toEqual(["Oslo", "Rome", "Oslo", "Bern"]);
    pick(items, "rename").run();
    expect(renames).toEqual(["city"]);
  });
});

describe("freezing columns from the header menu", () => {
  const withFreeze = (frozen: number) => {
    const s = setup();
    const set: number[] = [];
    s.ctx.frozen = frozen;
    s.ctx.setFrozen = (n) => set.push(n);
    s.ctx.columnOrder = ["city", "tenure", "plan"];
    return { ...s, set };
  };

  it("offers to freeze up to a column, and does so by the column's place among the columns drawn", () => {
    const { df, ctx, labels, pick, set } = withFreeze(0);
    const items = transformGridMenu({ kind: "column", column: column(df, "tenure") }, ctx);
    expect(labels(items)).toContain("Freeze columns up to tenure");
    expect(labels(items)).not.toContain("Unfreeze columns");
    pick(items, "freeze").run();
    expect(set).toEqual([2]);
    const first = transformGridMenu({ kind: "column", column: column(df, "city") }, ctx);
    expect(labels(first)).toContain("Freeze this column");
    pick(first, "freeze").run();
    expect(set).toEqual([2, 1]);
  });

  it("does not offer to freeze the last column (something has to scroll), nor what is already frozen", () => {
    const { df, ctx, labels } = withFreeze(0);
    expect(labels(transformGridMenu({ kind: "column", column: column(df, "plan") }, ctx))).not.toContain("Freeze columns up to plan");
    const same = withFreeze(2);
    expect(same.labels(transformGridMenu({ kind: "column", column: column(same.df, "tenure") }, same.ctx))).not.toContain("Freeze columns up to tenure");
  });

  it("offers to unfreeze once something is frozen, from any column or cell", () => {
    const { df, ctx, labels, pick, set, cell } = withFreeze(2);
    const header = transformGridMenu({ kind: "column", column: column(df, "plan") }, ctx);
    expect(labels(header)).toContain("Unfreeze columns");
    pick(header, "unfreeze").run();
    expect(set).toEqual([0]);
    expect(labels(transformGridMenu(cell(0, "tenure"), ctx))).toContain("Unfreeze columns");
  });

  it("offers nothing about freezing when the window gives no way to do it", () => {
    const { df, ctx, labels } = setup();
    expect(labels(transformGridMenu({ kind: "column", column: column(df, "city") }, ctx)).some((l) => /reeze/.test(l))).toBe(false);
  });
});

describe("right-click on a row number", () => {
  it("offers to remove or keep the row by its position", () => {
    const { df, ctx, labels, pick, edits } = setup();
    const items = transformGridMenu({ kind: "row", row: 1, range: { r0: 1, r1: 1, c0: 0, c1: 2 } }, ctx);
    expect(labels(items)).toEqual(["Remove row 1", "Keep only row 1"]);
    pick(items, "remove-rows").run();
    pick(items, "keep-rows").run();
    expect(values(run(df, edits[0]), "city")).toEqual(["Oslo", "Oslo", null, "Bern"]);
    expect(values(run(df, edits[1]), "city")).toEqual(["Rome"]);
  });

  it("names a run of rows by the numbers beside the grid (the first row is 0), and removes exactly those", () => {
    const { df, ctx, labels, pick, edits } = setup();
    const items = transformGridMenu({ kind: "row", row: 1, range: { r0: 1, r1: 3, c0: 0, c1: 2 } }, ctx);
    expect(labels(items)[0]).toBe("Remove rows 1–3");
    pick(items, "remove-rows").run();
    expect(values(run(df, edits[0]), "city")).toEqual(["Oslo", "Bern"]);
    expect(edits[0]).toEqual(rowsByPositionEdit("remove", 1, 3));
  });

  it("is switched off away from the last step, where a position would mean another table", () => {
    const { ctx } = setup(false);
    const items = transformGridMenu({ kind: "row", row: 0, range: { r0: 0, r1: 0, c0: 0, c1: 2 } }, ctx);
    expect(items.every((i) => i.disabled)).toBe(true);
    expect(items[0].label).toContain("open the last step first");
  });
});

describe("the column's other tools", () => {
  /** A menu that can add tools: each one is recorded with whether it was applied at once. */
  function withTools() {
    const made = setup();
    const added: { transformId: string; params: Record<string, unknown>; instant: boolean }[] = [];
    made.ctx.addTool = (transformId, params, instant) => added.push({ transformId, params, instant });
    made.ctx.columnOrder = made.df.columns.map((c) => c.name);
    return { ...made, added };
  }
  const header = (df: DataFrame, name: string): GridMenuTarget => ({ kind: "column", column: column(df, name) });
  const submenus = (items: ReturnType<typeof transformGridMenu>) => [...new Set(items.filter((i) => i.submenu).map((i) => i.submenu))];

  it("a text column offers the tools of the plan: duplicate, transform, replace, fill, split, group by, unpivot, move", () => {
    const { df, ctx, pick, added } = withTools();
    const items = transformGridMenu(header(df, "city"), ctx);
    expect(submenus(items)).toEqual(["Change type", "Transform", "Fill", "Unpivot", "Move"]);
    for (const id of ["duplicate", "replace-values", "split", "group-by", "remove-other-columns"]) expect(pick(items, id), id).toBeDefined();
    pick(items, "duplicate").run();
    pick(items, "case-upper").run();
    pick(items, "trim").run();
    pick(items, "length").run();
    pick(items, "fill-down").run();
    pick(items, "split").run();
    pick(items, "group-by").run();
    pick(items, "unpivot-others").run();
    expect(added).toEqual([
      { transformId: "duplicate-column", params: { column: "city" }, instant: true },
      { transformId: "normalize-case", params: { columns: ["city"], to: "uppercase" }, instant: true },
      { transformId: "trim-whitespace", params: { columns: ["city"], mode: "both" }, instant: true },
      { transformId: "derive-column", params: { outputName: "city length", formulaExpression: "LEN([city])" }, instant: true },
      { transformId: "fill-forward-backward", params: { direction: "forward", columns: ["city"] }, instant: true },
      { transformId: "split-column", params: { column: "city" }, instant: false },
      { transformId: "aggregate-group-by", params: { groupByColumns: ["city"] }, instant: false },
      { transformId: "melt", params: { idColumns: ["city"], valueColumns: ["tenure", "plan"] }, instant: false },
    ]);
  });

  it("a number column has no text transforms or split, and does not offer the type it already is", () => {
    const { df, ctx, pick } = withTools();
    const items = transformGridMenu(header(df, "tenure"), ctx);
    expect(submenus(items)).toEqual(["Change type", "Fill", "Unpivot", "Move"]);
    expect(pick(items, "split")).toBeUndefined();
    expect(pick(items, "case-lower")).toBeUndefined();
    expect(pick(items, "type-float64")).toBeUndefined();
    expect(pick(items, "type-string")).toBeDefined();
  });

  it("moving a column is one Reorder step, and a column at the edge cannot move past it", () => {
    const { df, ctx, pick, edits } = withTools();
    const items = transformGridMenu(header(df, "tenure"), ctx);
    pick(items, "move-end").run();
    expect(edits[0]).toEqual({ kind: "add", transformId: "reorder-columns", params: { orderedColumns: ["city", "plan", "tenure"] } });
    pick(items, "move-left").run();
    expect(run(df, edits[1]).columns.map((c) => c.name)).toEqual(["tenure", "city", "plan"]);
    const first = transformGridMenu(header(df, "city"), ctx);
    expect(pick(first, "move-left").disabled).toBe(true);
    expect(pick(first, "move-start").disabled).toBe(true);
    expect(pick(first, "move-right").disabled).toBe(false);
  });

  it("changing the type is a step, and removing the other columns keeps just this one", () => {
    const { df, ctx, pick, edits } = withTools();
    const items = transformGridMenu(header(df, "tenure"), ctx);
    pick(items, "type-string").run();
    expect(edits[0]).toMatchObject({ kind: "add", transformId: "cast-type" });
    pick(items, "remove-other-columns").run();
    expect(run(df, edits[1]).columns.map((c) => c.name)).toEqual(["tenure"]);
  });

  it("several columns can be merged, grouped by or unpivoted", () => {
    const { df, ctx, cell, pick, added } = withTools();
    const items = transformGridMenu(cell(0, "city", { names: ["city", "plan"] }), ctx);
    pick(items, "merge-columns").run();
    pick(items, "group-by-columns").run();
    pick(items, "unpivot-columns").run();
    expect(added.map((a) => [a.transformId, a.params, a.instant])).toEqual([
      ["merge-columns", { columns: ["city", "plan"] }, false],
      ["aggregate-group-by", { groupByColumns: ["city", "plan"] }, false],
      ["melt", { valueColumns: ["city", "plan"] }, false],
    ]);
    expect(df.rowCount).toBe(5);
  });

  it("a cell offers to replace its value everywhere, with the value already listed, and to keep rows that contain it", () => {
    const { ctx, cell, labels, pick, added, edits } = withTools();
    const items = transformGridMenu(cell(0, "city"), ctx);
    expect(labels(items)).toContain("Replace “Oslo” everywhere…");
    pick(items, "replace-everywhere").run();
    expect(added).toEqual([{ transformId: "standardize-values", params: { column: "city", mappings: [{ fromValues: ["Oslo"], toValue: "" }], unmappedBehavior: "leave_as_is" }, instant: false }]);
    pick(items, "keep-contains").run();
    expect(edits[0]).toMatchObject({ kind: "add", transformId: "filter-rows", params: { conditions: [{ column: "city", operator: "contains", value: "Oslo" }] } });
    expect(labels(transformGridMenu(cell(1, "tenure"), ctx))).not.toContain("Keep rows where tenure contains “18”");
  });
});

describe("the step edits behind it", () => {
  it("removing several columns extends an earlier remove-columns step, and keeping makes its own", () => {
    const earlier: PipelineStep[] = [{ id: "s1", transformId: "column-select", params: { action: "remove", columns: ["a"] }, enabled: true }];
    expect(removeColumnsEdit(earlier, ["b", "a", "c"])).toEqual({ kind: "update", stepId: "s1", params: { action: "remove", columns: ["a", "b", "c"] } });
    expect(removeColumnsEdit([], ["b", "b"])).toEqual({ kind: "add", transformId: "column-select", params: { action: "remove", columns: ["b"] } });
    expect(keepColumnsEdit(["x", "y", "x"])).toEqual({ kind: "add", transformId: "column-select", params: { action: "keep", columns: ["x", "y"] } });
  });
});
