import { describe, it, expect } from "vitest";
import "../../../lib/ml/preprocessing/transforms";
import { compilePandasSteps } from "../../../lib/dataHub/transform/codegen/pandas";
import { foldTypedStep } from "../../../lib/dataHub/transform/compileTypedSql";
import type { EngineHandle } from "../../../lib/dataHub/engine/types";
import type { PipelineStep } from "../../../lib/ml/preprocessing/types";

const step = (edits: unknown[]): PipelineStep => ({ id: "e", transformId: "edit-cells", enabled: true, params: { edits } });

/** An engine that only answers DESCRIBE, as a table of an id, a name and a number, and records what it was asked. */
function fakeEngine(asked: string[], duplicates = false): EngineHandle {
  return {
    query: async (sql: string) => {
      asked.push(sql);
      if (sql.startsWith("DESCRIBE")) return { columns: [], rowCount: 3, rows: [["id", "INTEGER"], ["name", "VARCHAR"], ["qty", "DOUBLE"]] };
      return { columns: [], rowCount: 1, rows: [[duplicates ? 2 : 1, 1]] };
    },
  } as unknown as EngineHandle;
}

describe("Edited cells in the code views", () => {
  it("the Python view writes the edits as data for one helper, ids and positions both", () => {
    const code = compilePandasSteps([
      step([
        { column: "name", row: 0, key: { column: "id", value: 1 }, from: "Ann", to: "Anne" },
        { column: "qty", row: 3, from: null, to: 2.5 },
        { column: "flag", row: 4, key: { column: "id", value: 5 }, from: true, to: false },
      ]),
    ]);
    expect(code.blockedAtStepId).toBeNull();
    expect(code.code).toContain("def _dh_edit_cells(");
    expect(code.code).toContain('{"column": "name", "row": 0, "key": {"column": "id", "value": 1}, "from": "Ann", "to": "Anne"}');
    expect(code.code).toContain('{"column": "qty", "row": 3, "from": None, "to": 2.5}');
    expect(code.code).toContain('"from": True, "to": False');
  });

  it("an empty step writes nothing", () => {
    expect(compilePandasSteps([step([])]).code).toContain("df = pd.read_csv");
    expect(compilePandasSteps([step([])]).blockedAtStepId).toBeNull();
  });
});

describe("Edited cells as SQL", () => {
  it("is a CASE on the id of each edit's row, applied only while the cell holds what was edited", async () => {
    const asked: string[] = [];
    const folded = await foldTypedStep(step([{ column: "name", row: 0, key: { column: "id", value: 7 }, from: "Ann", to: "O'Neil" }, { column: "qty", row: 1, key: { column: "id", value: 8 }, from: null, to: 2.5 }]), "SELECT * FROM t", fakeEngine(asked));
    expect(folded?.sql).toBe(`SELECT * REPLACE (CASE WHEN "id" = 7 AND "name" = 'Ann' THEN 'O''Neil' ELSE "name" END AS "name", CASE WHEN "id" = 8 AND "qty" IS NULL THEN 2.5 ELSE "qty" END AS "qty") FROM (SELECT * FROM t)`);
  });

  it("is refused, without asking the engine anything, for an edit with no id, an id changed by another edit, or more edits than a CASE should carry", async () => {
    const asked: string[] = [];
    expect(await foldTypedStep(step([{ column: "name", row: 0, from: "Ann", to: "x" }]), "SELECT * FROM t", fakeEngine(asked))).toBeNull();
    expect(await foldTypedStep(step([{ column: "id", row: 0, key: { column: "id", value: 1 }, from: 1, to: 2 }]), "SELECT * FROM t", fakeEngine(asked))).toBeNull();
    const many = Array.from({ length: 501 }, (_, i) => ({ column: "name", row: i, key: { column: "id", value: i }, from: "a", to: "b" }));
    expect(await foldTypedStep(step(many), "SELECT * FROM t", fakeEngine(asked))).toBeNull();
    expect(asked).toEqual([]);
  });

  it("is refused when the id repeats in the table, or a value does not fit its column", async () => {
    const edit = { column: "name", row: 0, key: { column: "id", value: 1 }, from: "Ann", to: "x" };
    expect(await foldTypedStep(step([edit]), "SELECT * FROM t", fakeEngine([], true))).toBeNull();
    expect(await foldTypedStep(step([{ ...edit, column: "qty", from: 1, to: "lots" }]), "SELECT * FROM t", fakeEngine([]))).toBeNull();
    expect(await foldTypedStep(step([{ ...edit, column: "gone" }]), "SELECT * FROM t", fakeEngine([]))).toBeNull();
  });
});
