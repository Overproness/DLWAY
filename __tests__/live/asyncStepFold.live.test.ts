// Opt-in: the steps that wait on something the page has (lib/dataHub/transform/foldReport.ts `async`, plus foldSchema.ts, D-63): Custom Code (a sandbox runs the person's code), Sentence Embedding (a language
// model), the thirteen picture steps (the browser's canvas) and Automated Schema Discovery. Each folds by running the step's OWN `fitAsync` / `transformAsync` in the page on the columns it reads and writing
// what it made into the query, so the table, the note, the state (and for the picture steps every picture the step stored) must equal the step's in memory on a REAL DuckDB. What is stood in for is only
// what a test run under Node does not have: the sandbox worker (the person's JavaScript is run with `new Function`, the Python by Python 3), the language model (a small deterministic stand-in the step
// reads as `globalThis.HF`), the browser's canvas (@napi-rs/canvas) and the project's disk storage (a Map). Needs DLWAY_LIVE_DUCKDB=wasm.
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Edge } from "@xyflow/react";
import { spawnSync } from "node:child_process";
import { DUCKDB_ENABLED, realEngine } from "../helpers/duckdbNodeEngine";
import { installCanvasShim, installFakeOpfs, installFakeSandboxWorkers, pictureUrl } from "../helpers/canvasShim";
import "../../lib/ml/preprocessing/transforms";
import { foldTable, pipelineOf, sameFrame, sameState, staysInMemory, step, equalFold, type ColumnSpec } from "../helpers/foldParity";
import { PipelineRunner } from "../../lib/ml/preprocessing/pipeline";
import { foldTypedStep } from "../../lib/dataHub/transform/compileTypedSql";
import { getTransform } from "../../lib/ml/preprocessing/registry";
import type { CellValue, DataFrame } from "../../lib/ml/preprocessing/types";
import type { EngineHandle } from "../../lib/dataHub/engine/types";
import { runGraph } from "../../lib/ml/preprocessing/graph/graphRunner";
import { prepFlowEngine, previewOf } from "../../lib/ml/preprocessing/graph/engineSteps";
import type { NodeResult, PrepFlowNode } from "../../lib/ml/preprocessing/graph/types";
import { engineResultToDataFrame } from "../../lib/dataHub/transform/loadDatasetSource";
import { applyStepsOnEngine, fitStepsOnEngine } from "../../lib/dataHub/transform/fitOnEngine";
import { dropHeld } from "../../lib/ml/preprocessing/heldRuns";

// PrepFlow's graph opens its engine through createEngine: hand it the test's
const hoisted = vi.hoisted(() => ({ engine: null as Promise<EngineHandle> | null }));
vi.mock("../../lib/dataHub/engine", () => ({ createEngine: () => hoisted.engine }));

// the sandbox workers of the person's code (the bridge in lib/ml/preprocessing/sandboxBridge.ts runs as it does in the browser, over a Worker that speaks their protocol: JavaScript is run with
// `new Function`, Python by Python 3) and the browser's private file system the pictures are stored in
const PYTHON = spawnSync("python", ["--version"]).status === 0;
installFakeSandboxWorkers((code, rows) => {
  const program = ["import json, sys", "df = json.loads(sys.stdin.read())", code, "if hasattr(df, 'to_dict'):", "    df = df.to_dict(orient='records')", "print(json.dumps(df, default=str))"].join("\n");
  const ran = spawnSync("python", ["-c", program], { input: JSON.stringify(rows), encoding: "utf8" });
  if (ran.status !== 0) throw new Error(ran.stderr.trim().split("\n").pop() || "Python failed");
  return JSON.parse(ran.stdout);
});
const stored = installFakeOpfs();

const text = (name: string): ColumnSpec => ({ name, sql: "VARCHAR", type: "string" });
const whole = (name: string): ColumnSpec => ({ name, sql: "INTEGER", type: "int64" });
const real = (name: string): ColumnSpec => ({ name, sql: "DOUBLE", type: "float64" });

describe.skipIf(!DUCKDB_ENABLED)("the steps that wait on the page fold: the person's code, a language model, the pictures", { timeout: 600_000 }, () => {
  // ---------------------------------------------------------------------------------------------------------------------------------------------------------------- Custom Code
  describe("Custom Code", () => {
    const COLUMNS = [whole("id"), text("name"), real("score"), text("tag")];
    const ROWS: CellValue[][] = [
      [1, "ada", 1.5, "x"],
      [2, "grace", 0.5, null],
      [3, "linus", 2.25, "y"],
      [4, "", 3, "x"],
      [5, "margaret", null, "z"],
    ];

    it("JavaScript: the table the code returns is the result, rows taken out and a column added included, and its note is the step's", async () => {
      const engine = await realEngine();
      const t = await foldTable(engine, COLUMNS, ROWS);
      const out = await equalFold(engine, t, "custom-code", { language: "javascript", code: "return hubData.filter((r) => r.score !== null && r.score > 1).map((r) => ({ ...r, double: r.score * 2, shout: r.name.toUpperCase() }));" }, "filter and add", { notes: true });
      expect(out.sql!.columns.map((c) => c.name)).toEqual(["id", "name", "score", "tag", "double", "shout"]);
      expect(out.sql!.rows.length).toBe(3);
      // the result need not look like the table: other columns, another count of rows
      await equalFold(engine, t, "custom-code", { language: "javascript", code: "const by = {}; for (const r of hubData) by[r.tag ?? 'none'] = (by[r.tag ?? 'none'] ?? 0) + 1; return Object.entries(by).map(([tag, n]) => ({ tag, n }));" }, "a summary", { notes: true });
      // no rows at all is a table with no columns (the step has no row to take the names from), which is not a query
      await staysInMemory(engine, t, "custom-code", { language: "javascript", code: "return [];" }, "no rows");
    });

    it.skipIf(!PYTHON)("Python: the same, with the rows as `df`", async () => {
      const engine = await realEngine();
      const t = await foldTable(engine, COLUMNS, ROWS);
      await equalFold(engine, t, "custom-code", { language: "python", code: "df = [dict(r, length=len(r['name'])) for r in df if r['id'] % 2 == 1]" }, "a column added to some rows", { notes: true });
    });

    it("code that fails is the step's failure: the table as it was, the error as the note, and the check does not hold", async () => {
      const engine = await realEngine();
      const t = await foldTable(engine, COLUMNS, ROWS);
      const out = await equalFold(engine, t, "custom-code", { language: "javascript", code: "throw new Error('no good');" }, "an error", { notes: true });
      expect(out.folded!.notes![0]).toMatch(/^Custom code error: .*no good/);
      expect(out.folded!.assertionPassed).toBe(false);
    });

    it("stays in memory when the setting is empty", async () => {
      const engine = await realEngine();
      const t = await foldTable(engine, COLUMNS, ROWS);
      await staysInMemory(engine, t, "custom-code", { language: "javascript", code: "   " }, "no code");
    });

    it("a result of more values than a query holds (300,000) is written into a table of the engine and is the step's, cell for cell", async () => {
      const engine = await realEngine();
      const t = await foldTable(engine, COLUMNS, ROWS);
      const out = await equalFold(engine, t, "custom-code", { language: "javascript", code: "return Array.from({ length: 300 }, (_, i) => Object.fromEntries(Array.from({ length: 1000 }, (_, j) => ['c' + j, j % 3 === 0 ? i + j + 0.1 : j % 3 === 1 ? 'r' + i : i % 2 === 0])));" }, "300,000 values", { notes: true });
      expect(out.folded!.sql, "the values are in a table, not in the query").toMatch(/fold_p_/);
      expect(out.sql!.rowCount).toBe(300);
    });
  });

  // ---------------------------------------------------------------------------------------------------------------------------------------------------------------- Sentence Embedding
  describe("Sentence Embedding", () => {
    const DIM = 6;
    const calls: string[][] = [];
    // a model that reads a text as numbers of its own: the same text gives the same numbers
    const embed = (s: string): number[] => Array.from({ length: DIM }, (_, j) => Array.from(s).reduce((sum, ch, i) => sum + ch.charCodeAt(0) * ((i + 1) * (j + 2) % 7), 0) / 100 - j * 0.3);
    beforeEach(() => {
      calls.length = 0;
      (globalThis as Record<string, unknown>)["HF"] = {
        env: { allowRemoteModels: true, allowLocalModels: false, localModelPath: "", backends: {} },
        pipeline: async () => async (batch: string[]) => {
          calls.push(batch);
          return batch.map((s) => ({ data: Float32Array.from(embed(s)) }));
        },
      };
    });
    afterAll(() => {
      delete (globalThis as Record<string, unknown>)["HF"];
    });

    const COLUMNS = [whole("id"), text("doc"), real("w")];
    const rows = (n: number): CellValue[][] => Array.from({ length: n }, (_, i) => [i, i % 7 === 3 ? "" : `document number ${i % 11} about ${["cats", "dogs", "birds"][i % 3]}`, i / 4]);

    it("the text column is taken out and a column for each number of the embedding is the last columns, normalized as the setting says; the size is kept in the state", async () => {
      const engine = await realEngine();
      const t = await foldTable(engine, COLUMNS, rows(40));
      const out = await equalFold(engine, t, "sentence-embed", { column: ["doc"], pooling: "mean", normalize: true, batchSize: 16 }, "normalized", { notes: true, state: true });
      expect(out.sql!.columns.map((c) => c.name)).toEqual(["id", "w", ...Array.from({ length: DIM }, (_, j) => `embed_${j}`)]);
      expect((out.folded!.state as { dimension: number }).dimension).toBe(DIM);
      expect(out.folded!.notes![0]).toMatch(/^Embedded 40 rows -> dim=6 using Xenova\/all-MiniLM-L6-v2/);
      await equalFold(engine, t, "sentence-embed", { column: ["doc"], pooling: "cls", normalize: false, batchSize: 7, modelId: "Xenova/another" }, "not normalized, a batch of 7, another model", { notes: true, state: true });
    });

    it("the state applied to another table embeds it with the same model and settings", async () => {
      const engine = await realEngine();
      const t = await foldTable(engine, COLUMNS, rows(30));
      const params = { column: ["doc"], pooling: "mean", normalize: true, batchSize: 8 };
      const out = await equalFold(engine, t, "sentence-embed", params, "learn", { state: true });
      const other = await foldTable(engine, COLUMNS, rows(9).map((r) => [r[0], `other text ${r[0]}`, r[2]]));
      const memory = await getTransform("sentence-embed")!.transformAsync!(other.df, { ...params, column: "doc" } as never, out.folded!.state as never);
      const applied = await foldTypedStep(step("sentence-embed", params), `SELECT * FROM ${other.name}`, engine, out.folded!.state);
      expect(applied, "applied folds").toBeTruthy();
      sameFrame("applied", await engine.query(applied!.sql), memory.df);
    });

    it("an embedding of more values than a query holds (600 texts of 400 numbers) is written into a table of the engine, beside the table's own columns", async () => {
      const engine = await realEngine();
      // 6 numbers a text, so 40,000 rows would be 240,000 values
      (globalThis as Record<string, unknown>)["HF"] = {
        env: { backends: {} },
        pipeline: async () => async (batch: string[]) => batch.map(() => ({ data: Float32Array.from({ length: 400 }, (_, j) => j) })),
      };
      const t = await foldTable(engine, COLUMNS, rows(600));
      const out = await equalFold(engine, t, "sentence-embed", { column: ["doc"] }, "600 texts of 400 numbers", { notes: true, state: true });
      expect(out.folded!.sql, "the numbers are in a table, joined to the rows").toMatch(/fold_n_/);
      expect(out.sql!.columns.length).toBe(2 + 400);
      expect((out.folded!.state as { dimension: number }).dimension).toBe(400);
    });
  });

  // ---------------------------------------------------------------------------------------------------------------------------------------------------------------- the pictures
  describe("the picture steps", () => {
    installCanvasShim();
    let counter = 0;
    // the key of a stored picture is random in the browser (a UUID); here it is the order the step stored it in, so the two runs of a step name what they stored alike
    vi.spyOn(globalThis.crypto, "randomUUID").mockImplementation(() => `00000000-0000-4000-8000-${String(++counter).padStart(12, "0")}` as `${string}-${string}-${string}-${string}-${string}`);

    // a sharp picture, a smooth one, a flat one, one with a bright shape on a dark ground, and two that cannot be read
    const PICTURES: string[] = [
      pictureUrl(20, 16, (c) => {
        for (let y = 0; y < 16; y++) for (let x = 0; x < 20; x++) { c.fillStyle = (x + y) % 2 === 0 ? "#f0f0f0" : `rgb(${(x * 37) % 255}, ${(y * 53) % 255}, 40)`; c.fillRect(x, y, 1, 1); }
      }),
      pictureUrl(20, 16, (c) => {
        const g = c.createLinearGradient(0, 0, 20, 0); g.addColorStop(0, "#102040"); g.addColorStop(1, "#e0a060"); c.fillStyle = g; c.fillRect(0, 0, 20, 16);
      }),
      pictureUrl(20, 16, (c) => { c.fillStyle = "#808080"; c.fillRect(0, 0, 20, 16); }),
      pictureUrl(24, 18, (c) => { c.fillStyle = "#101010"; c.fillRect(0, 0, 24, 18); c.fillStyle = "#f0f0f0"; c.fillRect(4, 4, 10, 8); c.beginPath(); c.arc(18, 9, 4, 0, Math.PI * 2); c.fill(); }),
    ];
    const COLUMNS = [whole("id"), text("photo"), text("label"), real("w")];
    const ROWS: CellValue[][] = [
      [1, PICTURES[0], "a", 0.5],
      [2, PICTURES[1], "b", 1.5],
      [3, PICTURES[2], "a", 2.5],
      [4, PICTURES[3], "b", 3.5],
      [5, "not-a-picture", "a", 4.5],
      [6, null, "b", 5.5],
      [7, PICTURES[0], "a", 6.5],
    ];

    /** The step folded and run in the engine, and the step run in memory, each from the same first key: the table, the notes, the state, and every picture stored must be the same. */
    async function pictures(engine: EngineHandle, params: Record<string, unknown>, id: string, t: Awaited<ReturnType<typeof foldTable>>, label: string) {
      const s = step(id, params);
      stored.clear();
      counter = 0;
      const folded = await foldTypedStep(s, `SELECT * FROM ${t.name}`, engine);
      const byFold = new Map(stored);
      stored.clear();
      counter = 0;
      const fitted = await PipelineRunner.fitTransform(pipelineOf([s]), t.df);
      const byStep = new Map(stored);
      expect(folded, `${label}: folds`).not.toBeNull();
      const sql = await engine.query(folded!.sql);
      sameFrame(label, sql, fitted.df);
      expect(folded!.notes, `${label}: notes`).toEqual(fitted.stepNotes?.[s.id]?.messages ?? []);
      const state = fitted.pipeline.fittedStates[s.id]?.state;
      if (state && Object.keys(state).length > 0) expect(sameState(folded!.state, state), `${label}: what it learned`).toBeNull();
      expect([...byFold.keys()], `${label}: the pictures stored`).toEqual([...byStep.keys()]);
      for (const [key, bytes] of byStep) expect(byFold.get(key)!.equals(bytes), `${label}: ${key}`).toBe(true);
      return { folded: folded!, sql, js: fitted.df, made: byStep.size };
    }

    const VISION: [string, Record<string, unknown>][] = [
      ["image-blur", { column: ["photo"], method: "gaussian", size: 3 }],
      ["image-edges", { column: ["photo"], method: "sobel" }],
      ["image-threshold", { column: ["photo"], mode: "otsu" }],
      ["image-morphology", { column: ["photo"], kind: "open", size: 3 }],
      ["image-contrast", { column: ["photo"], method: "equalize" }],
      ["image-texture", { column: ["photo"], features: ["mean_intensity"] }],
      ["image-shapes", { column: ["photo"], method: "contours" }],
      ["image-color-mask", { column: ["photo"], space: "hsv" }],
      ["image-measure", { column: ["photo"], features: ["mean_intensity", "sharpness"] }],
    ];

    it("the nine steps of Image Lab write a picture column beside the photos (or over them) and the numbers measured on the pictures, and store the pictures the step does", async () => {
      const engine = await realEngine();
      const t = await foldTable(engine, COLUMNS, ROWS);
      for (const [id, params] of VISION) {
        const out = await pictures(engine, params, id, t, id);
        expect(out.sql.columns.map((c) => c.name).slice(0, 2), id).toEqual(["id", "photo"]);
      }
    });

    it("a picture column written over, and only numbers added", async () => {
      const engine = await realEngine();
      const t = await foldTable(engine, COLUMNS, ROWS);
      const over = await pictures(engine, { column: ["photo"], method: "box", size: 3, output: "replace" }, "image-blur", t, "replace");
      expect(over.sql.columns.map((c) => c.name)).toEqual(["id", "photo", "label", "w"]);
      expect(over.made).toBeGreaterThan(0);
      const numbers = await pictures(engine, { column: ["photo"], method: "canny", output: "numbers", features: ["white_fraction", "sharpness", "histogram_8"] }, "image-edges", t, "numbers");
      expect(numbers.made).toBe(0);
      expect(numbers.sql.columns.map((c) => c.name)).toEqual(["id", "photo", "photo_white_fraction", "photo_sharpness", ...Array.from({ length: 8 }, (_, i) => `photo_histogram_8_${i}`), "label", "w"]);
    });

    it("Augmentation, Normalization and Quality check write the column over (or a flag) and keep their settings as the state", async () => {
      const engine = await realEngine();
      const t = await foldTable(engine, COLUMNS, ROWS);
      const aug = await pictures(engine, { column: ["photo"], flipHorizontal: true, flipVertical: true, rotationRange: 20, brightnessRange: 0.2, cropFraction: 0.8, randomSeed: 5 }, "image-augment", t, "augment");
      expect(aug.made).toBe(5);
      const norm = await pictures(engine, { column: ["photo"], channelMeans: [0.5, 0.5, 0.5], channelStds: [0.25, 0.25, 0.25] }, "image-normalize", t, "normalize");
      expect(norm.made).toBe(5);
      const flag = await pictures(engine, { column: ["photo"], varianceThreshold: 500, mode: "flag" }, "image-quality-check", t, "flag");
      expect(flag.sql.columns.map((c) => c.name)).toEqual(["id", "photo", "label", "w", "is_blurry"]);
      // some of the pictures are flat or smooth, and the ones that cannot be read are not called either
      const flags = flag.sql.rows.map((r) => r[4]);
      expect(flags).toContain(true);
      expect(flags).toContain(false);
      expect(flags).toContain(null);
    });

    it("Quality check set to remove takes the blurred pictures' rows out, which makes the table the result", async () => {
      const engine = await realEngine();
      const t = await foldTable(engine, COLUMNS, ROWS);
      const out = await pictures(engine, { column: ["photo"], varianceThreshold: 500, mode: "remove" }, "image-quality-check", t, "remove");
      expect(out.sql.rows.length).toBeLessThan(ROWS.length);
      expect(out.sql.columns.map((c) => c.name)).toEqual(["id", "photo", "label", "w", "is_blurry"]);
    });

    it("Resize writes a tensor for each picture, and the shape it sets for the model builder goes back beside the query", async () => {
      const engine = await realEngine();
      const t = await foldTable(engine, COLUMNS, ROWS);
      const out = await pictures(engine, { column: ["photo"], targetHeight: 8, targetWidth: 10, channels: 3, method: "bilinear" }, "image-resize", t, "resize");
      expect(out.folded.metadata).toEqual({ imageShape: [8, 10, 3] });
      expect(out.made).toBe(5);
      await pictures(engine, { column: ["photo"], targetHeight: 6, targetWidth: 6, channels: 1, method: "nearest" }, "image-resize", t, "nearest, one channel");
    });

    it("the state applied to another table runs the step as it was set", async () => {
      const engine = await realEngine();
      const t = await foldTable(engine, COLUMNS, ROWS);
      const params = { column: ["photo"], targetHeight: 4, targetWidth: 4, channels: 3, method: "bilinear" };
      const learned = await pictures(engine, params, "image-resize", t, "learn");
      const other = await foldTable(engine, COLUMNS, ROWS.slice(0, 3).map((r) => [r[0], PICTURES[3], r[2], r[3]]));
      stored.clear();
      counter = 0;
      const memory = await getTransform("image-resize")!.transformAsync!(other.df, params as never, learned.folded.state as never);
      const byStep = new Map(stored);
      stored.clear();
      counter = 0;
      const applied = await foldTypedStep(step("image-resize", params), `SELECT * FROM ${other.name}`, engine, learned.folded.state);
      expect(applied, "applied folds").toBeTruthy();
      sameFrame("applied", await engine.query(applied!.sql), memory.df);
      expect([...stored.keys()]).toEqual([...byStep.keys()]);
    });

    it("PrepFlow's graph over a table the engine holds: a picture step runs in the engine, and the shape a resize sets goes on with the table to the next step and the result that is saved", async () => {
      const engine = await realEngine();
      hoisted.engine = Promise.resolve(engine);
      const t = await foldTable(engine, COLUMNS, ROWS);
      const nodes: PrepFlowNode[] = [
        { id: "src", position: { x: 0, y: 0 }, data: { kind: "source", datasetId: "d", datasetName: "d" } },
        { id: "s0", position: { x: 0, y: 0 }, data: { kind: "step", transformId: "image-resize", params: { column: ["photo"], targetHeight: 5, targetWidth: 5, channels: 3 }, enabled: true, status: "configured" } },
        { id: "s1", position: { x: 0, y: 0 }, data: { kind: "step", transformId: "rename-column", params: { renames: [{ oldName: "label", newName: "tag" }] }, enabled: true, status: "configured" } },
      ];
      const edges: Edge[] = [{ id: "e0", source: "src", target: "s0" }, { id: "e1", source: "s0", target: "s1" }];
      const go = async (source: NodeResult): Promise<Record<string, NodeResult>> => {
        const results: Record<string, NodeResult> = { src: source };
        await runGraph(nodes, edges, results, { onNodeResult: (id, r) => (results[id] = r), onNodeStatus: () => {} });
        return results;
      };
      counter = 0;
      const inPage = await go({ status: "ok", df: t.df, log: [] });
      const held = await previewOf(engine, `SELECT * FROM ${t.name}`);
      counter = 0;
      const inEngine = await go({ status: "ok", df: held.df, log: [], engine: held.frame });
      for (const id of ["s0", "s1"]) {
        const a = inPage[id];
        const b = inEngine[id];
        if (a?.status !== "ok" || b?.status !== "ok") throw new Error(`${id} did not run: ${b?.status === "error" ? b.error : a?.status === "error" ? a.error : ""}`);
        expect(b.engine, `${id} ran in the engine`).toBeDefined();
        expect(b.df.metadata?.imageShape, `${id}: the shape rides with the table`).toEqual([5, 5, 3]);
        expect(a.df.metadata?.imageShape).toEqual([5, 5, 3]);
        expect(b.engine!.metadata).toEqual({ imageShape: [5, 5, 3] });
        sameFrame(id, await engine.query(b.engine!.sql), a.df);
      }
      expect(inEngine.s0?.status === "ok" ? inEngine.s0.log.join(" ") : "").toMatch(/Ran in the data engine over 7 row\(s\)/);
    });

    it("stays in memory for settings the step stops at", async () => {
      const engine = await realEngine();
      const t = await foldTable(engine, COLUMNS, ROWS);
      await staysInMemory(engine, t, "image-blur", { column: ["photo"], method: "gaussian", size: 4 }, "an even size");
      await staysInMemory(engine, t, "image-blur", { column: ["nope"], method: "gaussian", size: 3 }, "a column the table does not have");
    });
  });

  // ---------------------------------------------------------------------------------------------------------------------------------------------------------------- Automated Schema Discovery
  describe("Automated Schema Discovery", () => {
    it("a whole-number column the step calls a decimal one, and a text of plain numbers, are cast to DOUBLE and hold the step's numbers; a code, true/false and the others are as they were; the types are the state", async () => {
      const engine = await realEngine();
      const t = await foldTable(
        engine,
        [whole("id"), real("price"), text("name"), { name: "big", sql: "BIGINT", type: "int64" }, text("n"), text("code"), { name: "ok", sql: "BOOLEAN", type: "boolean" }],
        [[1, 1.5, "a", 10, "10", "007", true], [2, null, "b", 20, "2.50", "010", false], [3, 2.5, "", null, "", "123", null], [4, 3, "d", 5, "-3", "9", true]],
      );
      const out = await equalFold(engine, t, "schema-discovery", {}, "numbers written as text become numbers", { notes: true, state: true });
      expect(out.folded!.notes![0]).toBe("Updated types for 3 columns");
      expect(out.folded!.notes!.join(" ")).toMatch(/Left as they were.*: code, ok/);
      // the engine now holds decimal columns for the ones that changed, and the others as they were
      const described = await engine.query(`SELECT typeof("id"), typeof("big"), typeof("n"), typeof("code"), typeof("ok"), typeof("name") FROM (${out.folded!.sql}) LIMIT 1`);
      expect(described.rows[0]).toEqual(["DOUBLE", "DOUBLE", "DOUBLE", "VARCHAR", "BOOLEAN", "VARCHAR"]);
      // the text "007" is still "007"
      expect(out.sql!.rows.map((r) => r[out.sql!.columns.findIndex((c) => c.name === "code")])).toEqual(["007", "010", "123", "9"]);
      // a type given for a column that is already that type changes nothing
      await equalFold(engine, t, "schema-discovery", { overrideTypes: { name: "string", price: "float64" } }, "overrides that agree", { notes: true, state: true });
      // a type the person gives is theirs: the text is cast to it, a value that does not fit is empty
      const given = await equalFold(engine, t, "schema-discovery", { overrideTypes: { code: "int64", n: "float64" } }, "a code the person calls a whole number", { notes: true, state: true });
      expect(given.sql!.rows.map((r) => r[given.sql!.columns.findIndex((c) => c.name === "code")]).map(Number)).toEqual([7, 10, 123, 9]);
      await equalFold(engine, await foldTable(engine, [whole("id"), text("amount")], [[1, "1,234"], [2, "5"], [3, "x"]]), "schema-discovery", { overrideTypes: { amount: "float64" } }, "a thousands separator, a value that is no number", { notes: true, state: true });
    });

    it("a column the step calls a date keeps its values and is a column of dates in the engine (D-65); what no date reader reads is empty, and counted (D-66)", async () => {
      const engine = await realEngine();
      const dates = await foldTable(engine, [whole("id"), text("d")], [[1, "2024-01-05"], [2, "2024-02-01"], [3, null]]);
      const found = await equalFold(engine, dates, "schema-discovery", {}, "text of dates is a label", { notes: true, state: true });
      expect(found.sql!.columns.find((c) => c.name === "d")!.type, "a column of dates").toMatch(/^Date/);
      // a text with a time of day is a TIMESTAMP, the date alone a DATE; the person's own word for it is the same
      const stamps = await foldTable(engine, [whole("id"), text("d")], [[1, "2024-01-05 10:11:12"], [2, "2024-02-01"]]);
      const stamped = await equalFold(engine, stamps, "schema-discovery", { overrideTypes: { d: "datetime" } }, "dates given by the person", { notes: true, state: true });
      expect(stamped.sql!.columns.find((c) => c.name === "d")!.type).toMatch(/^Timestamp/);
      // a column of dates the engine holds is a column of dates: its cells are counts of milliseconds, which are not "decimal numbers" to the step
      const engineDates = await foldTable(engine, [whole("id"), { name: "d", sql: "DATE", type: "datetime" }, { name: "ts", sql: "TIMESTAMP", type: "datetime" }], [[1, "2024-01-05", "2024-01-05 10:11:12.5"], [2, "2024-02-01", null]]);
      const kept = await equalFold(engine, engineDates, "schema-discovery", {}, "dates the engine holds stay dates", { notes: true, state: true });
      expect(kept.js.columns.map((c) => c.type)).toEqual(["float64", "datetime", "datetime"]);
      expect(kept.sql!.columns.map((c) => c.type).slice(1).every((t) => /^(Date|Timestamp)/.test(t ?? ""))).toBe(true);
      // a column the person calls a date that holds a text no date reader reads: that cell is empty, as a value that fails any other cast is, and the step says how many
      const odd = await foldTable(engine, [whole("id"), text("d")], [[1, "2024-01-05"], [2, "next week"], [3, ""], [4, "2024-02-30"]]);
      const oddOut = await equalFold(engine, odd, "schema-discovery", { overrideTypes: { d: "datetime" } }, "a text that is no date, called one", { notes: true, state: true });
      expect(oddOut.folded!.notes).toContain('"d": 2 values failed cast to datetime (→ null)');
      expect(oddOut.sql!.rows.map((r) => r[oddOut.sql!.columns.findIndex((c) => c.name === "d")] === null)).toEqual([false, true, true, true]);
      // numbers written as text, called dates (D-66): "12" is no date, so it is empty; a count of milliseconds written out is no date either, a date is
      const numbers = await foldTable(engine, [whole("id"), text("d")], [[1, "12"], [2, "7.5"], [3, "2024-01-05"], [4, "1700000000000"], [5, null]]);
      const numbersOut = await equalFold(engine, numbers, "schema-discovery", { overrideTypes: { d: "datetime" } }, "numbers written as text, called dates", { notes: true, state: true });
      expect(numbersOut.folded!.notes!.join(" ")).toMatch(/"d": \d values failed cast to datetime \(→ null\)/);
      expect(numbersOut.js.columns[1].type).toBe("datetime");
      // a text with a word and a number that a browser reads as a date and the date steps do not ("Room 5") is not called a date on its own: the column is left as it was, and the step says so
      const rooms = await foldTable(engine, [whole("id"), text("room")], [[1, "Room 5"], [2, "Room 6"]]);
      const roomsOut = await equalFold(engine, rooms, "schema-discovery", {}, "a word with a number in it", { notes: true, state: true });
      expect(roomsOut.folded!.notes!.join(" ")).toMatch(/Left as they were.*: room/);
      expect(roomsOut.js.columns[1].type).toBe("string");
      expect((roomsOut.folded!.state as { discoveredSchema: Record<string, string> }).discoveredSchema.room).toBe("string");
      // a column with nothing in it has nothing to discover: the step does not call it `unknown` (the engine cannot carry that), it stays as it was, and so does a column given that type
      const empty = await foldTable(engine, [real("price"), real("none")], [[1.5, null], [2.5, null]]);
      const emptyOut = await equalFold(engine, empty, "schema-discovery", {}, "a column with nothing in it", { notes: true, state: true });
      expect(emptyOut.folded!.notes).toEqual(["Updated types for 0 columns"]);
      expect((emptyOut.folded!.state as { discoveredSchema: Record<string, string> }).discoveredSchema.none).toBe("float64");
      const unknown = await equalFold(engine, empty, "schema-discovery", { overrideTypes: { none: "unknown" } }, "a column given the type unknown", { notes: true, state: true });
      expect((unknown.folded!.state as { discoveredSchema: Record<string, string> }).discoveredSchema.none).toBe("float64");
      // the step reads a hexadecimal as a number (Number("0x10") is 16) and the engine does not: held to the step's values, so the step stays in memory
      const hex = await foldTable(engine, [whole("id"), text("h")], [[1, "0x10"], [2, "7"]]);
      await staysInMemory(engine, hex, "schema-discovery", { overrideTypes: { h: "float64" } }, "a text the step and the engine read differently");
      // a whole-number column called a whole number is what the step leaves it as: nothing to cast
      const words = await foldTable(engine, [whole("id"), real("x")], [[1, 1.5], [2, 2.5]]);
      const same = await equalFold(engine, words, "schema-discovery", { overrideTypes: { id: "int64" } }, "an override that agrees", { notes: true, state: true });
      expect(same.folded!.notes).toEqual(["Updated types for 0 columns"]);
    });

    it("a column the person calls text holds the text the step makes of it, \"5\" where SQL writes 5.0 (D-66)", async () => {
      const engine = await realEngine();
      const numbers = await foldTable(
        engine,
        [whole("id"), real("x"), { name: "ok", sql: "BOOLEAN", type: "boolean" }, { name: "d", sql: "DATE", type: "datetime" }, text("name")],
        [[1, 5, true, "2024-01-05", "a"], [2, 2.5, false, "2024-02-01", ""], [3, null, null, null, null], [4, -0.5, true, "1999-12-31", "d"]],
      );
      const out = await equalFold(engine, numbers, "schema-discovery", { overrideTypes: { id: "string", x: "string", ok: "string", d: "string" } }, "numbers, truth values and dates called text", { notes: true, state: true });
      expect(out.folded!.notes![0]).toBe("Updated types for 4 columns");
      const col = (name: string): unknown[] => out.sql!.rows.map((r) => r[out.sql!.columns.findIndex((c) => c.name === name)]);
      expect(col("x")).toEqual(["5", "2.5", null, "-0.5"]);
      expect(col("id")).toEqual(["1", "2", "3", "4"]);
      expect(col("ok")).toEqual(["true", "false", null, "true"]);
      const described = await engine.query(`SELECT typeof("id"), typeof("x"), typeof("ok"), typeof("d"), typeof("name") FROM (${out.folded!.sql}) LIMIT 1`);
      expect(described.rows[0]).toEqual(["VARCHAR", "VARCHAR", "VARCHAR", "VARCHAR", "VARCHAR"]);
    });

    it("a state applied to another table casts the columns it names to the types it learned, as the step does (a text another table writes with a leading zero is the number it says)", async () => {
      const engine = await realEngine();
      const t = await foldTable(engine, [whole("id"), real("price"), text("name")], [[1, 1.5, "a"], [2, 2.5, "b"]]);
      const out = await equalFold(engine, t, "schema-discovery", {}, "learn", { state: true });
      const other = await foldTable(engine, [whole("id"), whole("other"), text("name")], [[7, 1, "z"]]);
      const memory = getTransform("schema-discovery")!.transform(other.df, {} as never, out.folded!.state as never);
      const applied = await foldTypedStep(step("schema-discovery", {}), `SELECT * FROM ${other.name}`, engine, out.folded!.state);
      expect(applied, "applied folds").toBeTruthy();
      sameFrame("applied", await engine.query(applied!.sql), memory.df);
      expect(applied!.notes).toEqual(memory.diagnostics);
      // learned on a text of plain numbers, applied to a table whose text has a leading zero, a separator and a word: the cast is the lenient one (a value that does not fit is empty), the same in the step and the SQL
      const train = await foldTable(engine, [whole("id"), text("n")], [[1, "10"], [2, "2.5"], [3, "7"]]);
      const learned = await equalFold(engine, train, "schema-discovery", {}, "learn a text of numbers", { notes: true, state: true });
      expect((learned.folded!.state as { discoveredSchema: Record<string, string> }).discoveredSchema.n).toBe("float64");
      const val = await foldTable(engine, [whole("id"), text("n")], [[4, "007"], [5, "1,200"], [6, "word"], [7, null], [8, ""]]);
      const valMemory = getTransform("schema-discovery")!.transform(val.df, {} as never, learned.folded!.state as never);
      const valApplied = await foldTypedStep(step("schema-discovery", {}), `SELECT * FROM ${val.name}`, engine, learned.folded!.state);
      expect(valApplied, "applied to a table of other texts folds").toBeTruthy();
      sameFrame("applied to other texts", await engine.query(valApplied!.sql), valMemory.df);
      expect(valApplied!.notes).toEqual(valMemory.diagnostics);
      expect(valMemory.df.columns[1].values).toEqual([7, 1200, null, null, null]);
    });
  });

  // ---------------------------------------------------------------------------------------------------------------------------------------------------------------- a refusal after the run (D-64)
  describe("a fold that ran the step and cannot make a query of the result hands the result to the step in memory", () => {
    const COLUMNS = [whole("id"), text("name"), real("score")];
    const ROWS: CellValue[][] = [[1, "ada", 1.5], [2, "grace", 0.5], [3, "linus", 2.25], [4, "", 3]];
    const runs = (): number => Number((globalThis as Record<string, unknown>)["__customRuns"] ?? 0);
    const count = (code: string): string => `globalThis.__customRuns = (globalThis.__customRuns ?? 0) + 1; ${code}`;
    // a text with a NUL in it: a query cannot say it, so the result cannot become one (and the step in memory holds it as it is)
    const NUL = count("return hubData.map((r) => ({ ...r, mark: 'a\\u0000b' + r.id }));");
    beforeEach(() => {
      (globalThis as Record<string, unknown>)["__customRuns"] = 0;
      dropHeld();
    });
    afterAll(() => {
      delete (globalThis as Record<string, unknown>)["__customRuns"];
      dropHeld();
    });

    const graphOf = (params: Record<string, unknown>): { nodes: PrepFlowNode[]; edges: Edge[] } => ({
      nodes: [
        { id: "src", position: { x: 0, y: 0 }, data: { kind: "source", datasetId: "d", datasetName: "d" } },
        { id: "s0", position: { x: 0, y: 0 }, data: { kind: "step", transformId: "custom-code", params, enabled: true, status: "configured" } },
        { id: "s1", position: { x: 0, y: 0 }, data: { kind: "step", transformId: "rename-column", params: { renames: [{ oldName: "name", newName: "who" }] }, enabled: true, status: "configured" } },
      ],
      edges: [{ id: "e0", source: "src", target: "s0" }, { id: "e1", source: "s0", target: "s1" }],
    });
    const go = async (params: Record<string, unknown>, source: NodeResult): Promise<Record<string, NodeResult>> => {
      const { nodes, edges } = graphOf(params);
      const results: Record<string, NodeResult> = { src: source };
      await runGraph(nodes, edges, results, { onNodeResult: (id, r) => (results[id] = r), onNodeStatus: () => {} });
      return results;
    };

    it("PrepFlow's graph over a table the engine holds: the code runs once, and the page's table is what the code made", async () => {
      const engine = await realEngine();
      hoisted.engine = Promise.resolve(engine);
      const t = await foldTable(engine, COLUMNS, ROWS);
      const params = { language: "javascript", code: NUL };
      // what the step makes over a table the page holds (one run)
      const inPage = await go(params, { status: "ok", df: t.df, log: [] });
      expect(runs(), "the page's own run").toBe(1);
      (globalThis as Record<string, unknown>)["__customRuns"] = 0;
      dropHeld();
      const held = await previewOf(engine, `SELECT * FROM ${t.name}`);
      const inEngine = await go(params, { status: "ok", df: held.df, log: [], engine: held.frame });
      expect(runs(), "the code ran once over a table the engine holds, not once in the fold and once in the page").toBe(1);
      const a = inPage.s0;
      const b = inEngine.s0;
      if (a?.status !== "ok" || b?.status !== "ok") throw new Error(`custom-code did not run: ${b?.status === "error" ? b.error : a?.status === "error" ? a.error : ""}`);
      // it ran in the page (the fold could not write the NUL), and made the table the page makes
      expect(b.engine, "the result is the page's table").toBeUndefined();
      expect(b.df.columns.map((c) => c.name)).toEqual(["id", "name", "score", "mark"]);
      expect(b.df.columns[3].values).toEqual(a.df.columns[3].values);
      expect(b.df.columns[3].values[0]).toBe("a\u0000b1");
      // and the step after it went on from that table
      expect(inEngine.s1?.status === "ok" ? inEngine.s1.df.columns.map((c) => c.name) : inEngine.s1).toEqual(["id", "who", "score", "mark"]);
    });

    it("the pipeline in memory after a fold that refused: one run, and the result is the one the pipeline gives without a fold", async () => {
      const engine = await realEngine();
      const t = await foldTable(engine, COLUMNS, ROWS);
      const s = step("custom-code", { language: "javascript", code: NUL });
      const folded = await foldTypedStep(s, `SELECT * FROM ${t.name}`, engine);
      expect(folded, "the fold refuses").toBeNull();
      expect(runs(), "the fold ran the code").toBe(1);
      const after = await PipelineRunner.fitTransform(pipelineOf([s]), t.df, { strict: true });
      expect(after.failedStepId).toBeUndefined();
      expect(runs(), "the pipeline did not run it again").toBe(1);
      // what it gave is what it gives on its own
      dropHeld();
      const alone = await PipelineRunner.fitTransform(pipelineOf([s]), t.df, { strict: true });
      expect(runs(), "without a fold the pipeline runs it").toBe(2);
      expect(after.df.columns, "the table the held run gave").toEqual(alone.df.columns);
      expect(after.df.columns.map((c) => c.name)).toEqual(["id", "name", "score", "mark"]);
      expect(after.stepNotes?.[s.id]?.messages).toEqual(alone.stepNotes?.[s.id]?.messages);
    });

    it("it is handed over once: the next run of the same step runs the code, and so does a run on another table or with other settings", async () => {
      const engine = await realEngine();
      const t = await foldTable(engine, COLUMNS, ROWS);
      const other = await foldTable(engine, COLUMNS, ROWS.map((r) => [r[0], r[1], (r[2] as number) + 1]));
      const s = step("custom-code", { language: "javascript", code: NUL });
      expect(await foldTypedStep(s, `SELECT * FROM ${t.name}`, engine)).toBeNull();
      expect(runs()).toBe(1);
      // another table: the held run is not its run
      await PipelineRunner.fitTransform(pipelineOf([s]), other.df, { strict: true });
      expect(runs(), "another table runs").toBe(2);
      // other settings: the same
      await PipelineRunner.fitTransform(pipelineOf([step("custom-code", { language: "javascript", code: NUL + " " })]), t.df, { strict: true });
      expect(runs(), "other settings run").toBe(3);
      // the table it was run on takes it, once
      await PipelineRunner.fitTransform(pipelineOf([s]), t.df, { strict: true });
      expect(runs(), "the held run is taken").toBe(3);
      await PipelineRunner.fitTransform(pipelineOf([s]), t.df, { strict: true });
      expect(runs(), "and only once").toBe(4);
    });

    it("dates the code returns are dates in the engine, written as the moments they are (D-65); a text no date reader reads, called a date, keeps the step in memory and the code runs once", async () => {
      const engine = await realEngine();
      const t = await foldTable(engine, COLUMNS, ROWS);
      // 'when' is text of dates: the table the code returns types it as a date, and the engine holds it so
      const code = count("return hubData.map((r) => ({ ...r, when: r.id % 2 ? '2024-03-0' + r.id : '2024-03-0' + r.id + ' 10:11:12', gone: r.id === 4 ? null : '2023-12-31' }));");
      const folded = await equalFold(engine, t, "custom-code", { language: "javascript", code }, "dates the code writes", { notes: true });
      expect(folded.sql!.columns.find((c) => c.name === "when")!.type).toMatch(/^Timestamp/);
      expect(folded.sql!.columns.find((c) => c.name === "gone")!.type).toMatch(/^Date/);
      // 'Room 1' is read as a date by the type inference (a browser reads "Room 1" as one) and by no step: the column cannot be written as dates, so the step runs once, in memory
      (globalThis as Record<string, unknown>)["__customRuns"] = 0;
      dropHeld();
      const odd = step("custom-code", { language: "javascript", code: count("return hubData.map((r) => ({ ...r, room: 'Room ' + r.id }));") });
      expect(await foldTypedStep(odd, `SELECT * FROM ${t.name}`, engine), "the fold refuses").toBeNull();
      expect(runs(), "the fold ran the code").toBe(1);
      const after = await PipelineRunner.fitTransform(pipelineOf([odd]), t.df, { strict: true });
      expect(after.failedStepId).toBeUndefined();
      expect(runs(), "the step in memory took the run the fold made").toBe(1);
      expect(after.df.columns.find((c) => c.name === "room")!.type).toBe("datetime");
    });

    it("a fold that wrote its query holds nothing: the step in memory runs the code, as it did", async () => {
      const engine = await realEngine();
      const t = await foldTable(engine, COLUMNS, ROWS);
      const s = step("custom-code", { language: "javascript", code: count("return hubData.map((r) => ({ ...r, twice: r.score * 2 }));") });
      expect(await foldTypedStep(s, `SELECT * FROM ${t.name}`, engine), "folds").toBeTruthy();
      expect(runs()).toBe(1);
      await PipelineRunner.fitTransform(pipelineOf([s]), t.df, { strict: true });
      expect(runs(), "nothing was handed over").toBe(2);
    });

    // ---- a run on some of the table's columns (D-66): the model reads the text column, the step in memory is given the whole table
    describe("a run on the columns the step reads, the table having others", () => {
      const embeds: string[][] = [];
      const done = (): number => embeds.flat().length;
      // an engine that cannot be written into: an embedding of 600 texts of 400 numbers is more values than a query holds, so the fold ran the model, and cannot write what it made
      const hostile = (engine: EngineHandle): EngineHandle =>
        Object.create(engine, {
          registerFile: {
            value: async () => {
              throw new Error("the engine cannot take the file");
            },
          },
        }) as EngineHandle;
      beforeEach(async () => {
        embeds.length = 0;
        // a table another test of the file wrote for the same result is the table (it is named by what is in it): an engine that cannot write would be given it, and the fold would not refuse
        const engine = await realEngine();
        for (const row of (await engine.query("SELECT table_name FROM duckdb_tables() WHERE table_name LIKE 'fold%'")).rows) await engine.query(`DROP TABLE IF EXISTS "${String(row[0])}"`);
        (globalThis as Record<string, unknown>)["HF"] = {
          env: { backends: {} },
          pipeline: async () => async (batch: string[]) => {
            embeds.push(batch);
            return batch.map((text) => ({ data: Float32Array.from({ length: 400 }, (_, j) => (text.length * 7 + j * 3) % 17) }));
          },
        };
      });
      afterAll(() => {
        delete (globalThis as Record<string, unknown>)["HF"];
      });
      const COLUMNS3 = [whole("id"), text("doc"), real("w")];
      const rows3 = (n: number): CellValue[][] => Array.from({ length: n }, (_, i) => [i, `document number ${i} ${"x".repeat(i % 9)}`, i / 4]);

      it("the model runs once: the step in memory takes the run the fold made on the text column, and puts the numbers where the fold would have", async () => {
        const engine = await realEngine();
        const t = await foldTable(engine, COLUMNS3, rows3(600));
        const s = step("sentence-embed", { column: ["doc"], normalize: false });
        expect(await foldTypedStep(s, `SELECT * FROM ${t.name}`, hostile(engine)), "the fold cannot write the numbers").toBeNull();
        expect(done(), "the fold ran the model on every text").toBe(600);
        const after = await PipelineRunner.fitTransform(pipelineOf([s]), t.df, { strict: true });
        expect(after.failedStepId).toBeUndefined();
        expect(done(), "the step in memory did not run it again").toBe(600);
        expect(after.df.columns.slice(0, 3).map((c) => c.name)).toEqual(["id", "w", "embed_0"]);
        expect(after.df.columns.length).toBe(2 + 400);
        // what the pipeline gives with nothing handed over
        dropHeld();
        const alone = await PipelineRunner.fitTransform(pipelineOf([s]), t.df, { strict: true });
        expect(done(), "without a run to take the pipeline runs the model").toBe(1200);
        expect(after.df.rowCount).toBe(alone.df.rowCount);
        expect(after.df.columns.map((c) => c.name)).toEqual(alone.df.columns.map((c) => c.name));
        expect(after.df.columns.every((c, i) => c.type === alone.df.columns[i].type && c.values.length === alone.df.columns[i].values.length && c.values.every((v, r) => Object.is(v, alone.df.columns[i].values[r])))).toBe(true);
        expect(after.stepNotes?.[s.id]?.messages).toEqual(alone.stepNotes?.[s.id]?.messages);
        expect(sameState(after.pipeline.fittedStates[s.id]?.state, alone.pipeline.fittedStates[s.id]?.state)).toBeNull();
        // it was handed over once
        await PipelineRunner.fitTransform(pipelineOf([s]), t.df, { strict: true });
        expect(done(), "the next run runs the model").toBe(1800);
      });

      it("PrepFlow's graph over a table the engine holds: one run of the model, and the page's table is the whole table with the numbers in it", async () => {
        const engine = await realEngine();
        hoisted.engine = Promise.resolve(engine);
        const t = await foldTable(engine, COLUMNS3, rows3(600));
        const nodes: PrepFlowNode[] = [
          { id: "src", position: { x: 0, y: 0 }, data: { kind: "source", datasetId: "d", datasetName: "d" } },
          { id: "s0", position: { x: 0, y: 0 }, data: { kind: "step", transformId: "sentence-embed", params: { column: ["doc"], normalize: false }, enabled: true, status: "configured" } },
        ];
        const edges = [{ id: "e0", source: "src", target: "s0" }];
        const run = async (source: NodeResult): Promise<NodeResult | undefined> => {
          const results: Record<string, NodeResult> = { src: source };
          await runGraph(nodes, edges, results, { onNodeResult: (id, r) => (results[id] = r), onNodeStatus: () => {} });
          return results.s0;
        };
        // the engine PrepFlow's graph folds in is the one it first took (a module keeps it: a handle of an earlier test of this file, over the same database): for this run it cannot take a file
        const folding = await prepFlowEngine();
        const held = await previewOf(folding, `SELECT * FROM ${t.name}`);
        const takesFiles = folding.registerFile;
        (folding as { registerFile: EngineHandle["registerFile"] }).registerFile = async () => {
          throw new Error("the engine cannot take the file");
        };
        let viaEngine: NodeResult | undefined;
        try {
          viaEngine = await run({ status: "ok", df: held.df, log: [], engine: held.frame });
        } finally {
          (folding as { registerFile: EngineHandle["registerFile"] }).registerFile = takesFiles;
        }
        expect(done(), "the fold's run was the only one").toBe(600);
        dropHeld();
        const inPage = await run({ status: "ok", df: held.df, log: [] });
        expect(done()).toBe(1200);
        if (viaEngine?.status !== "ok" || inPage?.status !== "ok") throw new Error(`the step did not run: ${viaEngine?.status === "error" ? viaEngine.error : inPage?.status === "error" ? inPage.error : ""}`);
        expect(viaEngine.engine, "the result is the page's table").toBeUndefined();
        expect(viaEngine.df.columns.map((c) => c.name)).toEqual(inPage.df.columns.map((c) => c.name));
        expect(viaEngine.df.columns.every((c, i) => c.values.every((v, r) => Object.is(v, inPage.df.columns[i].values[r])))).toBe(true);
      });

      it("a result that cannot be put among the table's other columns is not taken: the column it adds has the name of one the table has, so the model runs on the table the step is given", async () => {
        const engine = await realEngine();
        // the table has a column called embed_5, which is not one the step reads: what the step in memory writes there is the step's own business
        const t = await foldTable(engine, [whole("id"), text("doc"), real("embed_5")], rows3(600).map((r) => [r[0], r[1], r[2]]));
        const s = step("sentence-embed", { column: ["doc"], normalize: false });
        expect(await foldTypedStep(s, `SELECT * FROM ${t.name}`, hostile(engine))).toBeNull();
        expect(done()).toBe(600);
        const after = await PipelineRunner.fitTransform(pipelineOf([s]), t.df, { strict: true });
        expect(after.failedStepId).toBeUndefined();
        expect(done(), "the held run could not be placed, so the model ran again").toBe(1200);
      });

      it("a table in which another column differs does not take the run, nor does one in which the text differs", async () => {
        const engine = await realEngine();
        const t = await foldTable(engine, COLUMNS3, rows3(600));
        const s = step("sentence-embed", { column: ["doc"], normalize: false });
        expect(await foldTypedStep(s, `SELECT * FROM ${t.name}`, hostile(engine))).toBeNull();
        expect(done()).toBe(600);
        // the same texts and another number column: the columns the step reads are the same, so the run is taken (the step reads only them)
        const sameDocs = await foldTable(engine, COLUMNS3, rows3(600).map((r) => [r[0], r[1], (r[2] as number) + 1]));
        await PipelineRunner.fitTransform(pipelineOf([s]), sameDocs.df, { strict: true });
        expect(done(), "a table whose text is the same is the run's table").toBe(600);
        // other texts: the run is not this table's
        expect(await foldTypedStep(s, `SELECT * FROM ${t.name}`, hostile(engine))).toBeNull();
        expect(done()).toBe(1200);
        const otherTexts = await foldTable(engine, COLUMNS3, rows3(600).map((r) => [r[0], `${r[1]}!`, r[2]]));
        await PipelineRunner.fitTransform(pipelineOf([s]), otherTexts.df, { strict: true });
        expect(done(), "other texts run the model").toBe(1800);
      });

      it("a run that failed (a model that cannot be loaded) fails once with other columns beside the text: the step in memory is given the error", async () => {
        let loads = 0;
        (globalThis as Record<string, unknown>)["HF"] = {
          env: { backends: {} },
          pipeline: async () => {
            loads++;
            throw new Error("the model could not be downloaded");
          },
        };
        const engine = await realEngine();
        const t = await foldTable(engine, COLUMNS3, rows3(8));
        const s = step("sentence-embed", { column: ["doc"], normalize: false });
        expect(await foldTypedStep(s, `SELECT * FROM ${t.name}`, engine), "the fold refuses a run that failed").toBeNull();
        expect(loads).toBe(1);
        const after = await PipelineRunner.fitTransform(pipelineOf([s]), t.df, { strict: true });
        expect(after.failedStepId).toBe("s");
        expect(after.failedError).toMatch(/the model could not be downloaded/);
        expect(loads, "the step in memory did not try the model again").toBe(1);
      });
    });

    it("a run that failed (a model that cannot be loaded) fails once: the step in memory is given the error, not the model to load again", async () => {
      let loads = 0;
      (globalThis as Record<string, unknown>)["HF"] = {
        env: { backends: {} },
        pipeline: async () => {
          loads++;
          throw new Error("the model could not be downloaded");
        },
      };
      try {
        const engine = await realEngine();
        hoisted.engine = Promise.resolve(engine);
        // one column, the text: the table the fold reads is the table the step in memory is given
        const t = await foldTable(engine, [text("doc")], [["one"], ["two two"], ["three three three"]]);
        const params = { column: ["doc"], normalize: false, batchSize: 8 };
        const s = step("sentence-embed", params);
        expect(await foldTypedStep(s, `SELECT * FROM ${t.name}`, engine), "the fold refuses a run that failed").toBeNull();
        expect(loads, "the fold tried the model").toBe(1);
        const after = await PipelineRunner.fitTransform(pipelineOf([s]), t.df, { strict: true });
        expect(after.failedStepId, "the pipeline stops at the step").toBe("s");
        expect(after.failedError).toMatch(/the model could not be downloaded/);
        expect(loads, "and did not try the model again").toBe(1);
        // PrepFlow's graph over the table the engine holds says the same, with one try
        loads = 0;
        const held = await previewOf(engine, `SELECT * FROM ${t.name}`);
        const nodes: PrepFlowNode[] = [
          { id: "src", position: { x: 0, y: 0 }, data: { kind: "source", datasetId: "d", datasetName: "d" } },
          { id: "s0", position: { x: 0, y: 0 }, data: { kind: "step", transformId: "sentence-embed", params, enabled: true, status: "configured" } },
        ];
        const results: Record<string, NodeResult> = { src: { status: "ok", df: held.df, log: [], engine: held.frame } };
        await runGraph(nodes, [{ id: "e0", source: "src", target: "s0" }], results, { onNodeResult: (id, r) => (results[id] = r), onNodeStatus: () => {} });
        expect(results.s0?.status).toBe("error");
        expect(results.s0?.status === "error" ? results.s0.error : "").toMatch(/the model could not be downloaded/);
        expect(loads, "the graph tried the model once").toBe(1);
      } finally {
        delete (globalThis as Record<string, unknown>)["HF"];
      }
    });
  });

  // ---------------------------------------------------------------------------------------------------------------------------------------------------------------- a fitted flow
  describe("in a flow that fits on the training rows", () => {
    const partition = (table: string, which: string): string => `SELECT * EXCLUDE (split) FROM ${table} WHERE split = '${which}'`;

    it("what the steps learn on the training rows (the types, the size of an embedding) is the state the steps in memory keep, and the validation and test rows are given it", async () => {
      const dim = 5;
      (globalThis as Record<string, unknown>)["HF"] = {
        env: { backends: {} },
        pipeline: async () => async (batch: string[]) => batch.map((s) => ({ data: Float32Array.from({ length: dim }, (_, j) => (s.length * (j + 3)) % 11) })),
      };
      try {
        const engine = await realEngine();
        const parts = ["train", "train", "val", "train", "test", "val", "train", "test", "train", "val"];
        const t = await foldTable(engine, [whole("id"), real("price"), text("doc"), text("split")], parts.map((split, i) => [i, i % 2 ? 2.5 : null, `document ${i} ${"x".repeat(i)}`, split]));
        const steps = [step("schema-discovery", {}, "a"), step("sentence-embed", { column: ["doc"], normalize: false }, "b")];
        const frames: Record<string, DataFrame> = {};
        for (const part of ["train", "val", "test"]) frames[part] = engineResultToDataFrame(await engine.query(partition(t.name, part)));
        // in memory
        const fitted = await PipelineRunner.fitTransform(pipelineOf(steps), frames.train, { strict: true });
        expect(fitted.failedStepId).toBeUndefined();
        // in the engine
        const run = await fitStepsOnEngine(engine, steps, partition(t.name, "train"));
        if (!run.ok) throw new Error(`${run.failure.label}: ${run.failure.reason}`);
        for (const s of steps) {
          const found = sameState(run.fittedStates[s.id]?.state, fitted.pipeline.fittedStates[s.id]?.state);
          expect(found, `state of ${s.transformId}: ${found}`).toBeNull();
        }
        expect((run.fittedStates["b"].state as { dimension: number }).dimension).toBe(dim);
        sameFrame("train", await engine.query(run.sql), fitted.df);
        for (const part of ["val", "test"]) {
          const inMemory = await PipelineRunner.transform(fitted.pipeline, frames[part], { strict: true });
          expect(inMemory.failedStepId).toBeUndefined();
          const applied = await applyStepsOnEngine(engine, steps, run.fittedStates, partition(t.name, part));
          if (!applied.ok) throw new Error(`${part}: ${applied.failure.label}: ${applied.failure.reason}`);
          sameFrame(part, await engine.query(applied.sql), inMemory.df);
        }
      } finally {
        delete (globalThis as Record<string, unknown>)["HF"];
      }
    });
  });
});
