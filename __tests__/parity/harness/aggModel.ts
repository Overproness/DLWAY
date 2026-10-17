// A small star for the aggregation-table tests: a Sales fact of 20,000 lines over two years, a Date table with its year and month, and a Customer table with regions — built from rows, with the numbers worked out by hand
// from the same rows so a test can hold the model's answer to them.
import { SemanticModel } from "../../../lib/model/semantic";
import { tableFromRows } from "../../../lib/model/fromFrames";
import type { Cell, ModelDefinition } from "../../../lib/model/types";

export interface Star {
  rows: Record<string, Cell>[];
  def: ModelDefinition;
  model: SemanticModel;
}

const REGIONS = ["East", "West", "South", "North"];
const day = (y: number, m: number, d: number): number => Math.round((Date.UTC(y, m - 1, d) - Date.UTC(1899, 11, 30)) / 86_400_000);

export function buildStar(lines = 20_000): Star {
  const dates: Record<string, Cell>[] = [];
  for (let y = 2023; y <= 2024; y++) for (let m = 1; m <= 12; m++) for (let d = 1; d <= 28; d++) dates.push({ date_key: day(y, m, d), Year: y, Month: m });
  const customers = Array.from({ length: 40 }, (_, i) => ({ cust: `C${String(i + 1).padStart(2, "0")}`, region: REGIONS[i % 4] }));
  const rows: Record<string, Cell>[] = Array.from({ length: lines }, (_, i) => ({
    line: i + 1,
    date_key: dates[(i * 7) % dates.length].date_key,
    cust: customers[(i * 13) % customers.length].cust,
    qty: 1 + (i % 5),
    amount: 10 + ((i * 37) % 90),
  }));
  const def: ModelDefinition = {
    tables: [tableFromRows("Sales", rows, { columns: ["line", "date_key", "cust", "qty", "amount"] }), tableFromRows("Date", dates, { columns: ["date_key", "Year", "Month"] }), tableFromRows("Customer", customers, { columns: ["cust", "region"] })],
    relationships: [
      { many: { table: "Sales", column: "date_key" }, one: { table: "Date", column: "date_key" } },
      { many: { table: "Sales", column: "cust" }, one: { table: "Customer", column: "cust" } },
    ],
    measures: [],
  };
  return { rows, def, model: new SemanticModel(def) };
}

/** By hand: the sum of a column of the lines whose date and customer satisfy a test. */
export function sumWhere(star: Star, column: string, keep: (date: { Year: number; Month: number }, region: string) => boolean): number {
  const dates = new Map(star.def.tables[1].columns[0].values.map((k, i) => [k, { Year: star.def.tables[1].columns[1].values[i] as number, Month: star.def.tables[1].columns[2].values[i] as number }]));
  const regions = new Map(star.def.tables[2].columns[0].values.map((c, i) => [c, star.def.tables[2].columns[1].values[i] as string]));
  return star.rows.filter((r) => keep(dates.get(r.date_key)!, regions.get(r.cust)!)).reduce((s, r) => s + Number(r[column]), 0);
}
