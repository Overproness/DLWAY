// Opt-in: a PrepFlow workflow over a table the data engine holds (lib/ml/preprocessing/graph/engineSteps.ts, plan 19 P step 4b) gives the same table as the same workflow run in the
// page on the same rows. Ten steps that fold to SQL run through runGraph twice: once on the rows as a DataFrame (the JavaScript steps), once with the Source as the engine's table,
// where each step is written onto the query and only the first rows come back. The engine's whole result (every row of the last step's query) must equal the JavaScript's; each
// step's row count and its preview must match too, and a step that does not fold must stop the run with the reason, not run in the page. Needs DLWAY_LIVE_DUCKDB (wasm or the
// Node build); DLWAY_PREPFLOW_ROWS sets the rows (100,000 by default).
import { describe, it, expect, vi, beforeAll, afterAll } from "vitest";
import type { Edge } from "@xyflow/react";
import { DUCKDB_ENABLED, realEngine } from "../helpers/duckdbNodeEngine";
import type { EngineHandle } from "../../lib/dataHub/engine/types";
import "../../lib/ml/preprocessing/transforms";
import { runGraph } from "../../lib/ml/preprocessing/graph/graphRunner";
import type { NodeResult, PrepFlowNode } from "../../lib/ml/preprocessing/graph/types";
import { ENGINE_PREVIEW_ROWS, previewOf } from "../../lib/ml/preprocessing/graph/engineSteps";
import { WHOLE_READ_MAX_ROWS } from "../../lib/dataHub/cursor";
import { chunking, dropChunkFiles } from "../../lib/ml/preprocessing/graph/chunkedStep";
import { engineResultToDataFrame } from "../../lib/dataHub/transform/loadDatasetSource";

const hoisted = vi.hoisted(() => ({ engine: null as Promise<EngineHandle> | null }));
vi.mock("../../lib/dataHub/engine", () => ({ createEngine: () => hoisted.engine }));

const N = Number(process.env.DLWAY_PREPFLOW_ROWS) || 100_000;

const STEPS: [string, Record<string, unknown>][] = [
  ["filter-rows", { conditions: [{ column: "qty", operator: "gt", value: "5" }], logic: "AND", action: "keep" }],
  ["normalize-case", { columns: ["segment"], to: "lowercase" }],
  ["derive-column", { outputName: "revenue", formulaExpression: "[qty] * [price]" }],
  ["round-numbers", { columns: ["revenue"], decimals: 1 }],
  ["conditional-column", { column: "price", operator: "gt", value: "500", thenValue: "high", elseValue: "low", outputName: "band" }],
  ["z-score-standardization", { columns: ["qty"] }],
  ["impute-constant", { columns: ["price"], fillValue: "0" }],
  ["one-hot-encode", { columns: ["region"] }],
  ["rename-column", { renames: [{ oldName: "day", newName: "order_day" }] }],
  ["percent-of-total", { column: "revenue" }],
];

function graph(steps: [string, Record<string, unknown>][]): { nodes: PrepFlowNode[]; edges: Edge[] } {
  const nodes: PrepFlowNode[] = [{ id: "src", position: { x: 0, y: 0 }, data: { kind: "source", datasetId: "d", datasetName: "d" } }];
  const edges: Edge[] = [];
  steps.forEach(([transformId, params], i) => {
    nodes.push({ id: `s${i}`, position: { x: 0, y: 0 }, data: { kind: "step", transformId, params, enabled: true, status: "configured" } });
    edges.push({ id: `e${i}`, source: i === 0 ? "src" : `s${i - 1}`, target: `s${i}` });
  });
  return { nodes, edges };
}

async function run(steps: [string, Record<string, unknown>][], source: NodeResult): Promise<Record<string, NodeResult>> {
  const { nodes, edges } = graph(steps);
  const results: Record<string, NodeResult> = { src: source };
  await runGraph(nodes, edges, results, { onNodeResult: (id, r) => (results[id] = r), onNodeStatus: () => {} });
  return results;
}

const same = (a: unknown, b: unknown): boolean => {
  if (a === null || a === undefined || b === null || b === undefined) return (a ?? null) === (b ?? null);
  if (typeof a === "number" || typeof b === "number" || typeof a === "bigint" || typeof b === "bigint") {
    const [x, y] = [Number(a), Number(b)];
    if (!Number.isFinite(x) || !Number.isFinite(y)) return Object.is(x, y);
    return Math.abs(x - y) <= 1e-9 * Math.max(1, Math.abs(x));
  }
  return a === b;
};

/** The first difference between two tables, or null. */
function difference(js: { columns: { name: string; values: unknown[] }[]; rowCount: number }, sql: { columns: { name: string; values: unknown[] }[]; rowCount: number }): string | null {
  const names = (t: typeof js) => t.columns.map((c) => c.name).join(",");
  if (names(js) !== names(sql)) return `columns: ${names(js)} vs ${names(sql)}`;
  if (js.rowCount !== sql.rowCount) return `rows: ${js.rowCount} vs ${sql.rowCount}`;
  for (let c = 0; c < js.columns.length; c++) {
    for (let r = 0; r < js.rowCount; r++) {
      if (!same(js.columns[c].values[r], sql.columns[c].values[r])) return `${js.columns[c].name} row ${r}: JS ${String(js.columns[c].values[r])} vs SQL ${String(sql.columns[c].values[r])}`;
    }
  }
  return null;
}

/** The same table with its rows sorted by what they hold (a join's rows come in no fixed order from a database). */
function inRowOrder(t: { columns: { name: string; type?: unknown; values: unknown[] }[]; rowCount: number }): { columns: { name: string; values: unknown[] }[]; rowCount: number } {
  const keys = Array.from({ length: t.rowCount }, (_, r) => ({ r, key: JSON.stringify(t.columns.map((c) => (c.values[r] === undefined || c.values[r] === "" ? null : c.values[r]))) }));
  keys.sort((x, y) => (x.key < y.key ? -1 : x.key > y.key ? 1 : 0));
  return { rowCount: t.rowCount, columns: t.columns.map((c) => ({ name: c.name, values: keys.map((k) => c.values[k.r]) })) };
}

describe.skipIf(!DUCKDB_ENABLED)("PrepFlow on a table the data engine holds", () => {
  let engine: EngineHandle;
  let rows: NodeResult;
  let inEngine: NodeResult;

  beforeAll(async () => {
    engine = await realEngine();
    hoisted.engine = Promise.resolve(engine);
    await engine.query(`CREATE TABLE pf_src AS SELECT
        CAST(i AS BIGINT) AS id,
        (['North', 'South', 'East', 'West', 'Central', 'Islands', 'Coast', 'Mountains'])[1 + (i * 7) % 8] AS region,
        (['Consumer', 'Corporate', 'Home Office', 'Small Business'])[1 + (i * 13) % 4] AS segment,
        CAST((i * 37) % 50 + 1 AS BIGINT) AS qty,
        CASE WHEN i % 19 = 0 THEN NULL ELSE ROUND(((i * 7919) % 100000) / 100.0 + 0.5, 2) END AS price,
        CAST(DATE '2020-01-01' + CAST((i * 3) % 2000 AS INTEGER) AS VARCHAR) AS day,
        CASE WHEN i % 2 = 0 THEN '0x10' ELSE '7' END AS hexn
      FROM range(${N}) t(i)`);
    rows = { status: "ok", df: engineResultToDataFrame(await engine.query("SELECT * FROM pf_src")), log: [] };
    const { df, frame } = await previewOf(engine, "SELECT * FROM pf_src");
    inEngine = { status: "ok", df, log: [], engine: frame };
  }, 300_000);

  afterAll(async () => {
    await engine?.close();
  });

  it("runs ten steps in the engine and gives the JavaScript's table", async () => {
    const t0 = performance.now();
    const js = await run(STEPS, rows);
    const t1 = performance.now();
    const viaEngine = await run(STEPS, inEngine);
    const t2 = performance.now();
    console.log(`[prepflowEngine] ${N} rows, 10 steps: JavaScript ${Math.round(t1 - t0)} ms, engine ${Math.round(t2 - t1)} ms`);
    for (let i = 0; i < STEPS.length; i++) {
      const a = js[`s${i}`];
      const b = viaEngine[`s${i}`];
      expect(a?.status, `step ${i} (${STEPS[i][0]}) in JavaScript: ${a?.status === "error" ? a.error : ""}`).toBe("ok");
      expect(b?.status, `step ${i} (${STEPS[i][0]}) in the engine: ${b?.status === "error" ? b.error : ""}`).toBe("ok");
      if (a?.status !== "ok" || b?.status !== "ok") continue;
      expect(b.engine, `step ${i} ran in the engine`).toBeDefined();
      expect(b.engine!.totalRows, `step ${i} rows`).toBe(a.df.rowCount);
      // the preview is the first rows of the JavaScript's table
      const head = { rowCount: Math.min(a.df.rowCount, ENGINE_PREVIEW_ROWS), columns: a.df.columns.map((c) => ({ name: c.name, values: c.values.slice(0, ENGINE_PREVIEW_ROWS) })) };
      expect(difference(head, b.df), `step ${i} (${STEPS[i][0]}) preview`).toBeNull();
    }
    const last = viaEngine[`s${STEPS.length - 1}`] as Extract<NodeResult, { status: "ok" }>;
    const whole = engineResultToDataFrame(await engine.query(last.engine!.sql));
    expect(difference((js[`s${STEPS.length - 1}`] as Extract<NodeResult, { status: "ok" }>).df, whole), "the whole result").toBeNull();
    expect(last.df.rowCount).toBeLessThanOrEqual(ENGINE_PREVIEW_ROWS);
  }, 900_000);

  it("reads the table into the page for a step that does not fold (up to what a page reads for a run), runs it there, and goes on from its table", async () => {
    // a text the step reads as a number and the engine does not (a hexadecimal) makes this Schema Discovery step one that does not fold: the cast is held to the step's own values
    const steps: [string, Record<string, unknown>][] = [STEPS[0], ["schema-discovery", { overrideTypes: { hexn: "float64" } }], STEPS[1]];
    const js = await run(steps, rows);
    const out = await run(steps, inEngine);
    expect(out.s0?.status).toBe("ok");
    expect(out.s0?.status === "ok" ? out.s0.engine : null, "the filter ran in the engine").toBeDefined();
    const a = js.s1;
    const b = out.s1;
    if (a?.status !== "ok" || b?.status !== "ok") throw new Error(`the Automated Schema Discovery step did not run: ${b?.status === "error" ? b.error : ""}`);
    expect(b.log[0]).toMatch(/runs in the page: the [\d,]+ row\(s\) the data engine holds were read into it/);
    expect(b.engine, "the table after a step run in the page is the page's own").toBeUndefined();
    expect(difference(a.df, b.df), "the Automated Schema Discovery step's whole table").toBeNull();
    // the next step is run on the page's table, as in the JavaScript run
    const c = out.s2;
    expect(c?.status, c?.status === "error" ? c.error : "").toBe("ok");
    expect(difference((js.s2 as Extract<NodeResult, { status: "ok" }>).df, (c as Extract<NodeResult, { status: "ok" }>).df), "the step after it").toBeNull();
  }, 600_000);

  it("a step the graph hands to a worker folds when the table is small enough for the page: the flow stays in the engine around it (D-62)", async () => {
    const steps: [string, Record<string, unknown>][] = [STEPS[0], ["fuzzy-cluster", { columns: ["region"], threshold: 2 }], STEPS[1]];
    const js = await run(steps, rows);
    const out = await run(steps, inEngine);
    const a = js.s1;
    const b = out.s1;
    if (a?.status !== "ok" || b?.status !== "ok") throw new Error(`the Fuzzy String Clustering step did not run: ${b?.status === "error" ? b.error : ""}`);
    expect(b.engine, "the step ran in the engine's query").toBeDefined();
    expect(b.log.join(" ")).not.toMatch(/runs in the page/);
    expect(b.log.join(" ")).toMatch(/Normalized [1-9][\d,]* values across 1 columns/);
    expect(b.engine!.totalRows).toBe(a.df.rowCount);
    const head = { rowCount: Math.min(a.df.rowCount, ENGINE_PREVIEW_ROWS), columns: a.df.columns.map((c) => ({ name: c.name, values: c.values.slice(0, ENGINE_PREVIEW_ROWS) })) };
    expect(difference(head, b.df), "the table after the step").toBeNull();
    const c = out.s2;
    expect(c?.status, c?.status === "error" ? c.error : "").toBe("ok");
    expect(c?.status === "ok" ? c.engine : undefined, "the step after it ran in the engine too").toBeDefined();
  }, 600_000);

  it("stops at a step that does not fold when the table has more rows than a page reads for a run, with the reason, instead of reading them", async () => {
    const held = inEngine as Extract<NodeResult, { status: "ok" }>;
    const big: NodeResult = { ...held, engine: { ...held.engine!, totalRows: WHOLE_READ_MAX_ROWS + 1 } };
    const out = await run([["schema-discovery", { overrideTypes: { hexn: "float64" } }], STEPS[1]], big);
    const stopped = out.s0;
    expect(stopped?.status).toBe("error");
    expect(stopped?.status === "error" ? stopped.error : "").toMatch(/runs in the page, and this table has 200,001 rows, more than the 200,000 a step in the page reads/);
    // nothing after it runs
    expect(out.s1).toBeUndefined();
  }, 300_000);

  // A join or a union of two tables of which the engine holds one or both: the page's own table (a small lookup) is written into the engine for it, and a step after it
  // reads the result. The same graph run on the rows in the page is the proof.
  it("runs a step that is not SQL, but works on one row at a time, on slices of the table, and the next step reads the result", async () => {
    await engine.query(`CREATE TABLE pf_text AS SELECT i AS id,
        CASE WHEN i % 11 = 0 THEN NULL ELSE (['running runs easily', 'Visit https://example.com/a/b?id=7 now', 'contact ann@example.org', 'plain words here', 'x9 y10 z11'])[1 + i % 5] || ' ' || CAST(i AS VARCHAR) END AS note,
        CAST(i % 7 AS BIGINT) AS qty,
        CASE WHEN i % 2 = 0 THEN '0x10' ELSE '7' END AS hexn
      FROM range(57) t(i)`);
    const sourceRows: NodeResult = { status: "ok", df: engineResultToDataFrame(await engine.query("SELECT * FROM pf_text")), log: [] };
    const held = await previewOf(engine, "SELECT * FROM pf_text");
    const sourceEngine: NodeResult = { status: "ok", df: held.df, log: [], engine: held.frame };
    const steps: [string, Record<string, unknown>][] = [
      ["filter-rows", { conditions: [{ column: "qty", operator: "gt", value: "0" }], logic: "AND", action: "keep" }],
      ["regex-extract", { column: "note", pattern: "(\\w+)@(\\w+)", groupIndex: 2, newColumnName: "domain" }],
      ["stem", { column: "note" }],
      // the record is written into the column `note`, which the step does not read: the step in memory writes over it, and a fold of the columns it reads would not, so it is worked out in slices
      ["build-structured", { format: "json", scope: "row", columns: ["id", "qty", "domain"], outputName: "note" }],
      ["filter-rows", { conditions: [{ column: "qty", operator: "gt", value: "1" }], logic: "AND", action: "keep" }],
    ];
    const before = chunking.rows;
    chunking.rows = 8;
    try {
      const js = await run(steps.slice(0, 4), sourceRows);
      const via = await run(steps, sourceEngine);
      for (let i = 0; i < 4; i++) expect(via[`s${i}`]?.status, `step ${i} (${steps[i][0]}): ${via[`s${i}`]?.status === "error" ? (via[`s${i}`] as { error: string }).error : ""}`).toBe("ok");
      const a = js.s3;
      const b = via.s3;
      if (a?.status !== "ok" || b?.status !== "ok") throw new Error("a step did not run");
      expect(b.engine, "the last slice-run step is held by the engine").toBeDefined();
      expect(b.engine!.totalRows).toBe(a.df.rowCount);
      expect(b.log.join(" ")).toMatch(/slice\(s\) of up to 8 rows/);
      expect(difference(a.df, engineResultToDataFrame(await engine.query(b.engine!.sql))), "the whole result of the step run in slices, after two that fold").toBeNull();
      // a step after the sliced ones that folds to SQL reads the slices' files
      const next = via.s4;
      expect(next?.status, next?.status === "error" ? next.error : "").toBe("ok");
      // a step that is neither SQL nor row-wise reads the table into the page and runs there (Automated Schema Discovery folds when it casts columns, makes text of them or calls columns dates; a text the step
      // reads as a number and the engine does not, a hexadecimal, makes it one that does not fold, so it runs in the page)
      const clustered = await run([["schema-discovery", { overrideTypes: { hexn: "float64" } }]], sourceEngine);
      expect(clustered.s0?.status, clustered.s0?.status === "error" ? clustered.s0.error : "").toBe("ok");
      expect(clustered.s0?.status === "ok" ? clustered.s0.log[0] : "").toMatch(/runs in the page: the 57 row\(s\)/);
      // a step run in slices (Advanced filter) whose check fails on a slice stops the run, as it does when the page runs it
      const bad = await run([["advanced-filter", { criteria: "nosuchcolumn = 1" }]], sourceEngine);
      expect(bad.s0?.status, "a criteria line that names no column").toBe("error");
      // and the same step with a criteria that holds keeps the rows of the slices that meet it
      const good = await run([["advanced-filter", { criteria: "qty >= 5" }]], sourceEngine);
      const kept = good.s0;
      if (kept?.status !== "ok") throw new Error(kept?.status === "error" ? kept.error : "the filter did not run");
      expect(kept.engine!.totalRows).toBe(Number((await engine.query("SELECT count(*) FROM pf_text WHERE qty >= 5")).rows[0][0]));
    } finally {
      chunking.rows = before;
      await Promise.all(["s0", "s1", "s2", "s3"].map((id) => dropChunkFiles(id)));
    }
  }, 300_000);

  it("joins and unions a table the engine holds with another, and the next step reads the result", async () => {
    await engine.query(`CREATE TABLE pf_dim AS SELECT * FROM (VALUES ('North', 'N', 1), ('South', 'S', 2), ('East', 'E', 3), ('Coast', 'C', 4), ('Nowhere', 'X', 5)) t(region, code, rank)`);
    const dimRows: NodeResult = { status: "ok", df: engineResultToDataFrame(await engine.query("SELECT * FROM pf_dim")), log: [] };
    const dimFrame = await previewOf(engine, "SELECT * FROM pf_dim");
    const dimEngine: NodeResult = { status: "ok", df: dimFrame.df, log: [], engine: dimFrame.frame };
    const small = await previewOf(engine, "SELECT * FROM pf_src WHERE id < 300");
    const smallRows: NodeResult = { status: "ok", df: engineResultToDataFrame(await engine.query("SELECT * FROM pf_src WHERE id < 300")), log: [] };
    const smallEngine: NodeResult = { status: "ok", df: small.df, log: [], engine: small.frame };

    const two = (kind: string, params: Record<string, unknown>, after: [string, Record<string, unknown>][]): { nodes: PrepFlowNode[]; edges: Edge[] } => {
      const nodes: PrepFlowNode[] = [
        { id: "src", position: { x: 0, y: 0 }, data: { kind: "source", datasetId: "d", datasetName: "d" } },
        { id: "dim", position: { x: 0, y: 0 }, data: { kind: "source", datasetId: "e", datasetName: "e" } },
        { id: "m", position: { x: 0, y: 0 }, data: { kind: "step", transformId: kind, params, enabled: true, status: "configured" } },
      ];
      const edges: Edge[] = [
        { id: "e0", source: "src", target: "m", targetHandle: "0" },
        { id: "e1", source: "dim", target: "m", targetHandle: "1" },
      ];
      after.forEach(([transformId, p], i) => {
        nodes.push({ id: `a${i}`, position: { x: 0, y: 0 }, data: { kind: "step", transformId, params: p, enabled: true, status: "configured" } });
        edges.push({ id: `ea${i}`, source: i === 0 ? "m" : `a${i - 1}`, target: `a${i}` });
      });
      return { nodes, edges };
    };
    const go = async (g: { nodes: PrepFlowNode[]; edges: Edge[] }, left: NodeResult, right: NodeResult): Promise<Record<string, NodeResult>> => {
      const results: Record<string, NodeResult> = { src: left, dim: right };
      await runGraph(g.nodes, g.edges, results, { onNodeResult: (id, r) => (results[id] = r), onNodeStatus: () => {} });
      return results;
    };

    const cases: { label: string; kind: string; params: Record<string, unknown>; after: [string, Record<string, unknown>][] }[] = [
      { label: "inner join", kind: "join", params: { keyPairs: [{ left: "region", right: "region" }], joinType: "inner", columnConflictResolution: "suffix_both", fuzzyMatch: false }, after: [["filter-rows", { conditions: [{ column: "qty", operator: "gt", value: "10" }], logic: "AND", action: "keep" }]] },
      { label: "left join", kind: "join", params: { keyPairs: [{ left: "region", right: "region" }], joinType: "left", columnConflictResolution: "suffix_both", fuzzyMatch: false }, after: [["rename-column", { renames: [{ oldName: "code", newName: "region_code" }] }]] },
      { label: "union by name", kind: "union", params: { columnAlignment: "name", schemaMismatchStrategy: "union_all_columns" }, after: [] },
    ];
    for (const c of cases) {
      const g = two(c.kind, c.params, c.after);
      const js = await go(g, smallRows, dimRows);
      const last = c.after.length === 0 ? "m" : `a${c.after.length - 1}`;
      const a = js[last];
      expect(a?.status, `${c.label} in JavaScript: ${a?.status === "error" ? a.error : ""}`).toBe("ok");
      // each way the two tables can be held: both by the engine, or the lookup in the page
      for (const [where, left, right] of [["both in the engine", smallEngine, dimEngine], ["the lookup in the page", smallEngine, dimRows], ["the left table in the page", smallRows, dimEngine]] as const) {
        const via = await go(g, left, right);
        const b = via[last];
        expect(b?.status, `${c.label}, ${where}: ${b?.status === "error" ? b.error : ""}`).toBe("ok");
        if (a?.status !== "ok" || b?.status !== "ok") continue;
        expect(b.engine, `${c.label}, ${where}: ran in the engine`).toBeDefined();
        expect(b.engine!.totalRows, `${c.label}, ${where}: rows`).toBe(a.df.rowCount);
        const whole = engineResultToDataFrame(await engine.query(b.engine!.sql));
        // as sets of rows: a database may return a join's rows in any order (the step in memory keeps the left table's), as in joinUnionFold.live.test.ts
        expect(difference(inRowOrder(a.df), inRowOrder(whole)), `${c.label}, ${where}: the whole result`).toBeNull();
      }
    }
    // a union of tables that hold dates: the engine's has a DATE and a TIMESTAMP, the page's two TIMESTAMPs (the page holds either as milliseconds)
    await engine.query(`CREATE TABLE pf_days AS SELECT i AS id, DATE '2024-01-01' + CAST(i AS INTEGER) AS day, TIMESTAMP '2024-03-05 10:00:00' + INTERVAL (i * 61) SECOND AS ts FROM range(40) t(i)`);
    await engine.query(`CREATE TABLE pf_days2 AS SELECT 100 + i AS id, TIMESTAMP '2025-01-01 00:00:00' + INTERVAL (i) DAY AS day, TIMESTAMP '2025-03-05 10:00:00.250' + INTERVAL (i * 61) SECOND AS ts FROM range(7) t(i)`);
    const daysFrame = await previewOf(engine, "SELECT * FROM pf_days");
    const daysEngine: NodeResult = { status: "ok", df: daysFrame.df, log: [], engine: daysFrame.frame };
    const daysRows: NodeResult = { status: "ok", df: engineResultToDataFrame(await engine.query("SELECT * FROM pf_days")), log: [] };
    const moreRows: NodeResult = { status: "ok", df: engineResultToDataFrame(await engine.query("SELECT * FROM pf_days2")), log: [] };
    const moreFrame = await previewOf(engine, "SELECT * FROM pf_days2");
    const moreEngine: NodeResult = { status: "ok", df: moreFrame.df, log: [], engine: moreFrame.frame };
    const unionOfDays = two("union", { columnAlignment: "name", schemaMismatchStrategy: "union_all_columns" }, []);
    const jsDays = (await go(unionOfDays, daysRows, moreRows)).m;
    expect(jsDays?.status, jsDays?.status === "error" ? jsDays.error : "").toBe("ok");
    for (const [where, left, right] of [["the second table in the page", daysEngine, moreRows], ["the first table in the page", daysRows, moreEngine], ["both in the engine", daysEngine, moreEngine]] as const) {
      const via = (await go(unionOfDays, left, right)).m;
      expect(via?.status, `a union with dates, ${where}: ${via?.status === "error" ? via.error : ""}`).toBe("ok");
      if (jsDays?.status !== "ok" || via?.status !== "ok") continue;
      expect(via.engine, `a union with dates, ${where}: ran in the engine`).toBeDefined();
      expect(via.engine!.totalRows).toBe(jsDays.df.rowCount);
      const whole = engineResultToDataFrame(await engine.query(via.engine!.sql));
      expect(difference(inRowOrder(jsDays.df), inRowOrder(whole)), `a union with dates, ${where}: the whole result`).toBeNull();
    }
    // a join on date keys, in the same three arrangements: the engine's DATE against a TIMESTAMP at midnight, and a timestamp against a timestamp
    await engine.query(`CREATE TABLE pf_days3 AS SELECT 1000 + i AS rid, TIMESTAMP '2024-01-05 00:00:00' + INTERVAL (i) DAY AS day, TIMESTAMP '2024-03-05 10:00:00' + INTERVAL (i * 3 * 61) SECOND AS ts, 'q' || CAST(i AS VARCHAR) AS tag FROM range(12) t(i)`);
    const keysFrame = await previewOf(engine, "SELECT * FROM pf_days3");
    const keysEngine: NodeResult = { status: "ok", df: keysFrame.df, log: [], engine: keysFrame.frame };
    const keysRows: NodeResult = { status: "ok", df: engineResultToDataFrame(await engine.query("SELECT * FROM pf_days3")), log: [] };
    for (const [label, keyPairs, joinType] of [
      ["a join on a date against a timestamp", [{ left: "day", right: "day" }], "inner"],
      ["a left join on a timestamp", [{ left: "ts", right: "ts" }], "left"],
      ["a join on a date and a timestamp", [{ left: "day", right: "day" }, { left: "ts", right: "ts" }], "outer"],
    ] as const) {
      const joinOfDays = two("join", { keyPairs, joinType, columnConflictResolution: "suffix_both", fuzzyMatch: false }, []);
      const jsJoin = (await go(joinOfDays, daysRows, keysRows)).m;
      expect(jsJoin?.status, `${label} in JavaScript: ${jsJoin?.status === "error" ? jsJoin.error : ""}`).toBe("ok");
      for (const [where, left, right] of [["both in the engine", daysEngine, keysEngine], ["the second table in the page", daysEngine, keysRows], ["the first table in the page", daysRows, keysEngine]] as const) {
        const via = (await go(joinOfDays, left, right)).m;
        expect(via?.status, `${label}, ${where}: ${via?.status === "error" ? via.error : ""}`).toBe("ok");
        if (jsJoin?.status !== "ok" || via?.status !== "ok") continue;
        expect(via.engine, `${label}, ${where}: ran in the engine`).toBeDefined();
        expect(via.engine!.totalRows, `${label}, ${where}: rows`).toBe(jsJoin.df.rowCount);
        expect(jsJoin.df.rowCount, `${label}: the join found rows`).toBeGreaterThan(0);
        expect(difference(inRowOrder(jsJoin.df), inRowOrder(engineResultToDataFrame(await engine.query(via.engine!.sql)))), `${label}, ${where}: the whole result`).toBeNull();
      }
    }
    // a join that does not fold (fuzzy) reads the engine's table into the page (299 rows) and runs there, as the JavaScript run does
    const fuzzyJoin = two("join", { keyPairs: [{ left: "region", right: "region" }], joinType: "inner", fuzzyMatch: true, fuzzyThreshold: 2, fuzzyMethod: "levenshtein" }, []);
    const fuzzy = await go(fuzzyJoin, smallEngine, dimRows);
    expect(fuzzy.m?.status, fuzzy.m?.status === "error" ? fuzzy.m.error : "").toBe("ok");
    expect(fuzzy.m?.status === "ok" ? fuzzy.m.log[0] : "").toMatch(/does not run in SQL with these settings, so the table\(s\) the data engine holds were read into the page/);
    const fuzzyJs = await go(fuzzyJoin, smallRows, dimRows);
    expect(difference(inRowOrder((fuzzyJs.m as Extract<NodeResult, { status: "ok" }>).df), inRowOrder((fuzzy.m as Extract<NodeResult, { status: "ok" }>).df)), "the fuzzy join's table").toBeNull();
    // and past what a page reads for a run, it stops with a reason instead
    const bigFrame: NodeResult = { ...smallEngine, engine: { ...(smallEngine as Extract<NodeResult, { status: "ok" }>).engine!, totalRows: WHOLE_READ_MAX_ROWS + 1 } };
    const stopped = await go(fuzzyJoin, bigFrame, dimRows);
    expect(stopped.m?.status).toBe("error");
    expect(stopped.m?.status === "error" ? stopped.m.error : "").toMatch(/does not run in SQL/);
  }, 600_000);

  // A step of two tables that is not a join or a union (what changed between two versions of a table, the quantities of two tables blended) is a report fold of foldReport.ts: each table the engine
  // holds is read whole, the step's own code runs on them, and the table it makes goes into the engine, where the steps after it read it.
  it("a step that compares two tables, one or both held by the engine, is one query with the steps after it", async () => {
    await engine.query(`CREATE TABLE pf_old AS SELECT i AS id, 'name' || CAST(i AS VARCHAR) AS name, CAST(i % 7 AS BIGINT) AS qty, ROUND(i * 1.5, 2) AS price FROM range(300) t(i)`);
    await engine.query(`CREATE TABLE pf_new AS SELECT i AS id, CASE WHEN i % 10 = 0 THEN 'renamed' || CAST(i AS VARCHAR) ELSE 'name' || CAST(i AS VARCHAR) END AS name, CAST(CASE WHEN i % 13 = 0 THEN 9 ELSE i % 7 END AS BIGINT) AS qty, ROUND(i * 1.5, 2) AS price FROM range(20, 330) t(i)`);
    const rowsOf = async (table: string): Promise<NodeResult> => ({ status: "ok", df: engineResultToDataFrame(await engine.query(`SELECT * FROM ${table}`)), log: [] });
    const heldBy = async (table: string): Promise<NodeResult> => {
      const held = await previewOf(engine, `SELECT * FROM ${table}`);
      return { status: "ok", df: held.df, log: [], engine: held.frame };
    };
    const nodes: PrepFlowNode[] = [
      { id: "src", position: { x: 0, y: 0 }, data: { kind: "source", datasetId: "d", datasetName: "d" } },
      { id: "dim", position: { x: 0, y: 0 }, data: { kind: "source", datasetId: "e", datasetName: "e" } },
      { id: "m", position: { x: 0, y: 0 }, data: { kind: "step", transformId: "compare-tables", params: { keyColumns: ["id"] }, enabled: true, status: "configured" } },
      { id: "a0", position: { x: 0, y: 0 }, data: { kind: "step", transformId: "filter-rows", params: { conditions: [{ column: "change", operator: "eq", value: "changed" }], logic: "AND", action: "keep" }, enabled: true, status: "configured" } },
    ];
    const edges: Edge[] = [
      { id: "e0", source: "src", target: "m", targetHandle: "0" },
      { id: "e1", source: "dim", target: "m", targetHandle: "1" },
      { id: "ea0", source: "m", target: "a0" },
    ];
    const go = async (left: NodeResult, right: NodeResult): Promise<Record<string, NodeResult>> => {
      const results: Record<string, NodeResult> = { src: left, dim: right };
      await runGraph(nodes, edges, results, { onNodeResult: (id, r) => (results[id] = r), onNodeStatus: () => {} });
      return results;
    };
    const js = await go(await rowsOf("pf_old"), await rowsOf("pf_new"));
    const a = js.a0;
    expect(a?.status, a?.status === "error" ? a.error : "").toBe("ok");
    if (a?.status !== "ok") return;
    expect(a.df.rowCount, "the comparison found changed rows").toBeGreaterThan(0);
    for (const [where, left, right] of [["both in the engine", await heldBy("pf_old"), await heldBy("pf_new")], ["the second table in the page", await heldBy("pf_old"), await rowsOf("pf_new")], ["the first table in the page", await rowsOf("pf_old"), await heldBy("pf_new")]] as const) {
      const via = await go(left, right);
      const compared = via.m;
      expect(compared?.status, `${where}: ${compared?.status === "error" ? compared.error : ""}`).toBe("ok");
      if (compared?.status !== "ok") continue;
      expect(compared.engine, `${where}: the comparison ran in the engine`).toBeDefined();
      const after = via.a0;
      expect(after?.status, `${where}: ${after?.status === "error" ? after.error : ""}`).toBe("ok");
      if (after?.status !== "ok") continue;
      expect(after.engine, `${where}: the filter after it ran in the engine`).toBeDefined();
      expect(after.engine!.totalRows, `${where}: rows`).toBe(a.df.rowCount);
      expect(difference(a.df, engineResultToDataFrame(await engine.query(after.engine!.sql))), `${where}: the whole result`).toBeNull();
    }
  }, 600_000);
});
