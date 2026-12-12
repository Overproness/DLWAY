// The model's tables written into the engine as JSON text (lib/model/dax/sql.ts `loadModelIntoEngine`, from `BULK_LOAD_ROWS` rows) hold the cells the INSERT ... VALUES path writes: text with
// quotes, backslashes, line breaks and non-Latin letters, empty cells, whole and fractional numbers, very large and very small ones, dates, true and false. A table with a cell JSON cannot
// carry (NaN, an infinity, -0, an unpaired surrogate in text) is written the old way, and the two ways end in the same table.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openEngine } from "../parity/harness/engine";
import { tableFromRows } from "../../lib/model/fromFrames";
import { SemanticModel } from "../../lib/model/semantic";
import { BULK_LOAD_ROWS, loadModelIntoEngine } from "../../lib/model/dax/sql";
import { DaxOnEngine } from "../../lib/model/dax/onEngine";
import type { Cell, ModelDefinition } from "../../lib/model/types";
import type { EngineHandle } from "../../lib/dataHub/engine/types";

let engine: EngineHandle;
beforeAll(async () => {
  engine = await openEngine();
}, 120_000);
afterAll(async () => {
  await engine.close();
});

const runner = () => ({ query: async (sql: string) => engine.query(sql) });

const TEXTS = ["plain", "it's", 'say "hi"', "back\\slash", "line\nbreak", "tab\there", "ünïcödé", "日本語", "emoji 😀", "", "  padded  ", "100%", "a,b", "[1,2]", '{"k":1}', null];
const NUMBERS = [0, 1, -1, 0.1, 1.5, 1e21, 1e-7, 123456789012345.6, -2.5e10, Number.MAX_SAFE_INTEGER, 2.2250738585072014e-308, 5e-324, null];

function definition(extra: Cell[] = []): ModelDefinition {
  const rows: Record<string, Cell>[] = [];
  for (let i = 0; i < 400; i++) {
    rows.push({ id: i, label: TEXTS[i % TEXTS.length], amount: NUMBERS[i % NUMBERS.length], flag: i % 3 === 0 ? true : i % 3 === 1 ? false : null, day: i % 7 === 0 ? null : 45000 + (i % 50) + (i % 2) * 0.5 });
  }
  extra.forEach((v, k) => (rows[k].amount = v));
  return { tables: [tableFromRows("T", rows, { dates: [] })], relationships: [], measures: [{ name: "Total", expression: "SUM(T[amount])" }] };
}

async function dump(prefix: string, model: SemanticModel, bulkFrom: number): Promise<{ rows: unknown[][]; types: string[] }> {
  const loaded = await loadModelIntoEngine(model.model, runner(), prefix, { bulkFrom });
  const name = loaded.names.get("t") as string;
  const result = await engine.query(`SELECT * FROM ${name} ORDER BY __id`);
  const types = (await engine.query(`DESCRIBE ${name}`)).rows.map((r) => `${String(r[0])}:${String(r[1])}`);
  return { rows: result.rows, types };
}

describe("a model table written as JSON text", () => {
  it("is the table INSERT ... VALUES writes", async () => {
    const model = new SemanticModel(definition());
    const bulk = await dump("dax_bulk_a", model, 0);
    const plain = await dump("dax_bulk_b", model, Infinity);
    expect(bulk.types).toEqual(plain.types);
    expect(bulk.rows.length).toBe(400);
    expect(bulk.rows).toEqual(plain.rows);
    // the interesting cells really are in it
    expect(bulk.rows.map((r) => r[2])).toContain("it's");
    expect(bulk.rows.map((r) => r[2])).toContain("line\nbreak");
    expect(bulk.rows.map((r) => r[2])).toContain("emoji 😀");
    expect(bulk.rows.map((r) => r[3])).toContain(1e21);
    expect(bulk.rows.map((r) => r[3])).toContain(5e-324);
  });

  it("is not used for a table JSON cannot carry: NaN, an infinity, -0 and an unpaired surrogate are written the old way, to the same table", async () => {
    for (const odd of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, -0]) {
      const model = new SemanticModel(definition([odd]));
      const bulk = await dump("dax_bulk_c", model, 0);
      const plain = await dump("dax_bulk_d", model, Infinity);
      expect(bulk.rows, `the cell ${Object.is(odd, -0) ? "-0" : String(odd)}`).toEqual(plain.rows);
    }
    const rows: Record<string, Cell>[] = [{ id: 1, label: "fine", amount: 1, flag: true, day: 1 }, { id: 2, label: "lone \ud800 surrogate", amount: 2, flag: false, day: 2 }];
    const model = new SemanticModel({ tables: [tableFromRows("T", rows)], relationships: [] });
    const bulk = await dump("dax_bulk_e", model, 0);
    const plain = await dump("dax_bulk_f", model, Infinity);
    expect(bulk.rows).toEqual(plain.rows);
  });

  it("is what a large model is written as, and DAX over it gives the evaluator's numbers", async () => {
    expect(BULK_LOAD_ROWS).toBeLessThanOrEqual(5_000);
    const rows: Record<string, Cell>[] = [];
    for (let i = 0; i < BULK_LOAD_ROWS * 3 + 7; i++) rows.push({ id: i, g: `g${i % 5}`, v: (i * 37) % 101, w: ((i * 7919) % 10000) / 100 });
    const model = new SemanticModel({
      tables: [tableFromRows("Big", rows)],
      relationships: [],
      measures: [{ name: "Sum v", expression: "SUM(Big[v])" }, { name: "Sales", expression: "SUMX(Big, Big[v] * Big[w])" }, { name: "Avg w", expression: "AVERAGE(Big[w])" }],
    });
    const onEngine = new DaxOnEngine(model, runner(), "dax_bulk_big");
    for (const f of ["SUM(Big[v])", "SUMX(Big, Big[v] * Big[w])", "AVERAGE(Big[w])", "COUNTROWS(Big)", 'CALCULATE(SUM(Big[v]), Big[g] = "g2")']) {
      const worked = await onEngine.scalar(f);
      expect(worked.via, f).toBe("sql");
      const expected = model.scalar(f) as number;
      expect(Math.abs((worked.value as number) - expected) <= 1e-9 * Math.max(1, Math.abs(expected)), `${f}: ${String(worked.value)} against ${String(expected)}`).toBe(true);
    }
    const q = await onEngine.summarize('EVALUATE SUMMARIZECOLUMNS(Big[g], "n", COUNTROWS(Big), "s", SUM(Big[v]))');
    expect(q.via).toBe("sql");
    expect(q.value.rows).toEqual(model.query('EVALUATE SUMMARIZECOLUMNS(Big[g], "n", COUNTROWS(Big), "s", SUM(Big[v]))')[0].rows);
    await onEngine.dispose();
  }, 120_000);
});
