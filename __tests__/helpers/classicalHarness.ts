// Runs the REAL generated training script of a classical model in Node, the way the worker does (a `dlway` object with the data and a
// reportMetrics that collects what the script reports), on small deterministic datasets. Used to prove that a saved model scores rows exactly as
// the script did.
import { generateClassicalCode, type ClassicalCodeOptions } from "../../components/studio/builder/classicalCodeGenerator";
import type { BuilderNodeData } from "../../components/studio/builder/types";

export type Row = Record<string, string | number>;

export function node(type: string, config: Record<string, string | number> = {}): BuilderNodeData {
  return { id: type, type, x: 0, y: 0, config };
}

/** A small reproducible random stream, so a fixture is the same every run. */
export function lcg(seed: number): () => number {
  let a = seed >>> 0;
  return () => ((a = (Math.imul(a, 1664525) + 1013904223) >>> 0) / 4294967296);
}

/** Train 60%, validation 20%, test 20%, spread evenly through the rows. */
const splitOf = (i: number): string => (i % 10 < 6 ? "train" : i % 10 < 8 ? "val" : "test");

/** Customers who leave (Yes) when tenure is short and charges are high, with noise. A categorical `contract` and `region` (a few blanks), so the
 *  mixed-type paths of the scripts are used. */
export function churnRows(n = 150, seed = 7): Row[] {
  const rand = lcg(seed);
  const contracts = ["month", "year", "two"];
  const regions = ["north", "south", "east", "west"];
  return Array.from({ length: n }, (_, i) => {
    const tenure = 1 + Math.floor(rand() * 72);
    const charges = Math.round((20 + rand() * 90) * 100) / 100;
    const calls = Math.floor(rand() * 10);
    const contract = contracts[Math.floor(rand() * 3)];
    const risk = (40 - tenure) / 40 + (charges - 60) / 100 + calls / 12 + (contract === "month" ? 0.4 : -0.2) + (rand() - 0.5) * 0.7;
    return {
      tenure,
      charges,
      calls,
      contract: rand() < 0.05 ? "" : contract,
      region: regions[Math.floor(rand() * 4)],
      Churn: risk > 0.55 ? "Yes" : "No",
      split: splitOf(i),
    };
  });
}

/** Three plans separated by their usage. Numbers only. */
export function planRows(n = 150, seed = 11): Row[] {
  const rand = lcg(seed);
  return Array.from({ length: n }, (_, i) => {
    const plan = ["basic", "plus", "pro"][i % 3];
    const level = plan === "basic" ? 1 : plan === "plus" ? 3 : 5;
    return { minutes: Math.round((level * 100 + (rand() - 0.5) * 220) * 10) / 10, data: Math.round((level * 2 + (rand() - 0.5) * 5) * 100) / 100, texts: Math.round(level * 20 + (rand() - 0.5) * 70), plan, split: splitOf(i) };
  });
}

/** A price that depends on size and age, plus noise, and a categorical neighbourhood. */
export function priceRows(n = 150, seed = 13): Row[] {
  const rand = lcg(seed);
  return Array.from({ length: n }, (_, i) => {
    const size = 40 + Math.floor(rand() * 160);
    const age = Math.floor(rand() * 50);
    const area = ["a", "b", "c"][Math.floor(rand() * 3)];
    return { size, age, area, price: Math.round((size * 3 + (50 - age) * 2 + (area === "a" ? 60 : 0) + (rand() - 0.5) * 40) * 100) / 100, split: splitOf(i) };
  });
}

export interface ScriptRun {
  /** What the script passed to dlway.reportMetrics. */
  payload: Record<string, unknown>;
  code: string;
  logs: string[];
}

export function runClassicalScript(nodes: BuilderNodeData[], rows: Row[], target: string, options: ClassicalCodeOptions = {}): ScriptRun {
  const headers = Object.keys(rows[0]);
  const code = generateClassicalCode(nodes, { name: "fixture", headers, rows: [], records: rows, targetColumn: target }, options);
  if (!code.includes("dlway.reportMetrics")) throw new Error(`No script was made: ${code.split("\n")[0]}`);
  const reports: Record<string, unknown>[] = [];
  const logs: string[] = [];
  const dlway = { payload: { hubData: rows, dataHeaders: headers }, reportMetrics: (p: Record<string, unknown>) => reports.push(p) };
  const quiet = { log: (...a: unknown[]) => logs.push(a.join(" ")), warn: (...a: unknown[]) => logs.push(a.join(" ")), error: (...a: unknown[]) => logs.push(a.join(" ")) };
  new Function("dlway", "console", "hubData", "dataHeaders", code)(dlway, quiet, rows, headers);
  if (reports.length === 0) throw new Error("The script reported nothing.");
  return { payload: reports[reports.length - 1], code, logs };
}
