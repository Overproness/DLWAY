// The page side of scripts/async-fold-check.mjs: the steps that wait on something the page has (lib/dataHub/transform/foldReport.ts `async`, foldSchema.ts) run in a REAL browser, through the real
// DuckDB-WASM engine, the browser's own canvas (OffscreenCanvas, createImageBitmap), its private file system (OPFS) and the real sandbox workers (public/js-sandbox-worker.js, and Pyodide from its
// CDN). Each step is folded (foldTypedStep) and run in memory (PipelineRunner.fitTransform) from the same table: the table, the notes, what it learned and every picture it stored must be the same.
// It runs on load and posts what it found to /report; the script judges it.

import { createEngine } from "@/lib/dataHub/engine/duckdb";
import "@/lib/ml/preprocessing/transforms";
import { PipelineRunner } from "@/lib/ml/preprocessing/pipeline";
import { dropHeld } from "@/lib/ml/preprocessing/heldRuns";
import { storeColumns } from "@/lib/dataHub/transform/foldStore";
import { foldTypedStep } from "@/lib/dataHub/transform/compileTypedSql";
import { engineResultToDataFrame } from "@/lib/dataHub/transform/loadDatasetSource";
import { readDate } from "@/lib/ml/preprocessing/transforms/datetime/extractDateParts";
import type { EngineHandle } from "@/lib/dataHub/engine/types";
import type { CellValue, DataFrame, PipelineStep, PreprocessingPipeline } from "@/lib/ml/preprocessing/types";

interface Check {
  name: string;
  ok: boolean;
  ms: number;
  detail?: string;
}
const checks: Check[] = [];
const ms = (since: number) => Math.round(performance.now() - since);
/** Tells the script where the page is, so a stop shows where. */
const progress = (label: string) => void fetch(`/step?${encodeURIComponent(label)}`).catch(() => undefined);

async function check(name: string, run: () => Promise<string | void>): Promise<void> {
  progress(name);
  const t0 = performance.now();
  try {
    const detail = await run();
    checks.push({ name, ok: true, ms: ms(t0), ...(detail ? { detail } : {}) });
  } catch (error) {
    checks.push({ name, ok: false, ms: ms(t0), detail: `${(error as Error)?.message ?? error}`.slice(0, 600) });
  }
}

const lit = (v: CellValue): string => (v === null ? "NULL" : typeof v === "string" ? `'${v.replace(/'/g, "''")}'` : typeof v === "boolean" ? (v ? "TRUE" : "FALSE") : String(v));
const pipelineOf = (steps: PipelineStep[]): PreprocessingPipeline => ({ id: "p", name: "p", steps, fittedStates: {}, version: 1, createdAt: 0, updatedAt: 0 });
const stepOf = (transformId: string, params: Record<string, unknown>): PipelineStep => ({ id: "s", transformId, enabled: true, params });

const same = (a: unknown, b: unknown): boolean => {
  if (a === null || a === undefined || b === null || b === undefined) return (a ?? null) === (b ?? null);
  if (typeof a === "number" || typeof b === "number" || typeof a === "bigint" || typeof b === "bigint") {
    const [x, y] = [Number(a), Number(b)];
    if (Number.isNaN(x) || Number.isNaN(y) || !Number.isFinite(x) || !Number.isFinite(y)) return Object.is(x, y);
    return Math.abs(x - y) <= 1e-9 * Math.max(1, Math.abs(x));
  }
  return a === b;
};

function sameState(a: unknown, b: unknown, path = ""): string | null {
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return `${path}: ${JSON.stringify(a)} vs ${JSON.stringify(b)}`;
    for (let i = 0; i < a.length; i++) {
      const found = sameState(a[i], b[i], `${path}[${i}]`);
      if (found) return found;
    }
    return null;
  }
  if (a && b && typeof a === "object" && typeof b === "object") {
    const keys = (o: object) => Object.keys(o).filter((k) => (o as Record<string, unknown>)[k] !== undefined).sort();
    if (JSON.stringify(keys(a)) !== JSON.stringify(keys(b))) return `${path}: keys ${JSON.stringify(keys(a))} vs ${JSON.stringify(keys(b))}`;
    for (const k of keys(a)) {
      const found = sameState((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k], `${path}.${k}`);
      if (found) return found;
    }
    return null;
  }
  return same(a, b) ? null : `${path}: ${String(a)} vs ${String(b)}`;
}

function sameFrame(label: string, sql: { columns: { name: string }[]; rows: unknown[][] }, js: DataFrame): void {
  const [a, b] = [sql.columns.map((c) => c.name), js.columns.map((c) => c.name)];
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${label}: columns ${JSON.stringify(a)} vs ${JSON.stringify(b)}`);
  if (sql.rows.length !== js.rowCount) throw new Error(`${label}: ${sql.rows.length} rows in SQL vs ${js.rowCount} in memory`);
  js.columns.forEach((c, i) =>
    c.values.forEach((v, r) => {
      // a column of dates: the engine gives the moment in ms where a step may hold the text of a date, and an empty text is an empty cell (D-65): they are the same when they name the same moment
      const [x, y] = [sql.rows[r][i], v];
      const none = (cell: unknown) => cell === null || cell === undefined || (typeof cell === "string" && cell.trim() === "");
      const equal = c.type === "datetime" ? (none(x) || none(y) ? none(x) && none(y) : readDate(x, true) === readDate(y, true)) : same(x, y);
      if (!equal) throw new Error(`${label}: ${c.name} row ${r}: SQL ${String(sql.rows[r][i]).slice(0, 80)} vs memory ${String(v).slice(0, 80)}`);
    }),
  );
}

interface ColumnSpec {
  name: string;
  sql: string;
}
/** The tables this page made: a window's engine keeps its session between runs, so each run names its own and drops them at the end. */
const made: string[] = [];
const runId = Math.random().toString(36).slice(2, 8);
async function makeTable(engine: EngineHandle, columns: ColumnSpec[], rows: CellValue[][]): Promise<{ name: string; df: DataFrame }> {
  const name = `ac_${runId}_${made.length + 1}`;
  made.push(name);
  await engine.query(`CREATE TABLE ${name} (${columns.map((c) => `"${c.name}" ${c.sql}`).join(", ")})`);
  if (rows.length > 0) await engine.query(`INSERT INTO ${name} VALUES ${rows.map((r) => `(${r.map(lit).join(", ")})`).join(", ")}`);
  return { name, df: engineResultToDataFrame(await engine.query(`SELECT * FROM ${name}`)) };
}

// ------------------------------------------------------------------------------------------------------------------------------------------------------------------ the browser's disk
const STORE = "dlway-datasets";
async function storeDir(): Promise<FileSystemDirectoryHandle> {
  return (await navigator.storage.getDirectory()).getDirectoryHandle(STORE, { create: true });
}
const hex = (buffer: ArrayBuffer) => Array.from(new Uint8Array(buffer), (b) => b.toString(16).padStart(2, "0")).join("");
/** What the store held before this page wrote to it (a profile that is not empty keeps its files: only what the page made is looked at and removed). */
let baseline = new Set<string>();
async function storeNames(): Promise<string[]> {
  const names: string[] = [];
  const dir = await storeDir();
  for await (const [name, handle] of (dir as unknown as { entries(): AsyncIterable<[string, FileSystemHandle]> }).entries()) if (handle.kind === "file") names.push(name);
  return names;
}
/** Every file the page stored, by name, as the SHA-256 of its bytes. */
async function snapshot(): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const dir = await storeDir();
  for await (const [name, handle] of (dir as unknown as { entries(): AsyncIterable<[string, FileSystemHandle]> }).entries()) {
    if (handle.kind !== "file" || baseline.has(name)) continue;
    const bytes = await (await (handle as FileSystemFileHandle).getFile()).arrayBuffer();
    out.set(name, hex(await crypto.subtle.digest("SHA-256", bytes)));
  }
  return out;
}
async function clearStore(): Promise<void> {
  const dir = await storeDir();
  for (const name of [...(await snapshot()).keys()]) await dir.removeEntry(name);
}
/** The key of a stored picture is random (a UUID): here it is the order the step stored it in, so the two runs of a step name what they stored alike. */
let counter = 0;
const realUuid = crypto.randomUUID.bind(crypto);
function fixedUuids(on: boolean): void {
  if (!on) {
    delete (crypto as unknown as Record<string, unknown>).randomUUID;
    if (crypto.randomUUID !== realUuid) (crypto as unknown as Record<string, unknown>).randomUUID = realUuid;
    return;
  }
  counter = 0;
  (crypto as unknown as Record<string, unknown>).randomUUID = () => `00000000-0000-4000-8000-${String(++counter).padStart(12, "0")}`;
}

/** The step folded and run in memory, each from the same first key: the table, the notes, the state and every picture stored must be the same. Returns what each took. */
async function parity(engine: EngineHandle, t: { name: string; df: DataFrame }, transformId: string, params: Record<string, unknown>) {
  const s = stepOf(transformId, params);
  await clearStore();
  fixedUuids(true);
  const t0 = performance.now();
  const folded = await foldTypedStep(s, `SELECT * FROM ${t.name}`, engine);
  const sql = folded ? await engine.query(folded.sql) : null;
  const foldMs = ms(t0);
  const byFold = await snapshot();
  await clearStore();
  fixedUuids(true);
  const t1 = performance.now();
  const fitted = await PipelineRunner.fitTransform(pipelineOf([s]), t.df);
  const stepMs = ms(t1);
  const byStep = await snapshot();
  await clearStore();
  fixedUuids(false);
  if (!folded || !sql) throw new Error(`${transformId}: does not fold`);
  if (fitted.failedStepId && transformId !== "custom-code") throw new Error(`${transformId}: the step failed in memory: ${JSON.stringify(fitted.stepNotes?.[s.id]?.messages)}`);
  sameFrame(transformId, sql, fitted.df);
  const [notes, theirs] = [JSON.stringify(folded.notes ?? []), JSON.stringify(fitted.stepNotes?.[s.id]?.messages ?? [])];
  if (notes !== theirs) throw new Error(`${transformId}: notes ${notes} vs ${theirs}`);
  const state = fitted.pipeline.fittedStates[s.id]?.state;
  if (state && Object.keys(state).length > 0) {
    const found = sameState(folded.state, state);
    if (found) throw new Error(`${transformId}: what it learned: ${found}`);
  }
  if (JSON.stringify([...byFold.keys()]) !== JSON.stringify([...byStep.keys()])) throw new Error(`${transformId}: the pictures stored: ${[...byFold.keys()].length} vs ${[...byStep.keys()].length}`);
  for (const [key, hash] of byStep) if (byFold.get(key) !== hash) throw new Error(`${transformId}: picture ${key} differs`);
  return { folded, sql, foldMs, stepMs, made: byStep.size };
}

// ------------------------------------------------------------------------------------------------------------------------------------------------------------------ pictures from the browser's canvas
async function pictureUrl(width: number, height: number, paint: (ctx: OffscreenCanvasRenderingContext2D) => void): Promise<string> {
  const canvas = new OffscreenCanvas(width, height);
  paint(canvas.getContext("2d")!);
  const blob = await canvas.convertToBlob({ type: "image/png" });
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return `data:image/png;base64,${btoa(binary)}`;
}

async function makePictures(): Promise<string[]> {
  return [
    await pictureUrl(20, 16, (c) => {
      for (let y = 0; y < 16; y++) for (let x = 0; x < 20; x++) { c.fillStyle = (x + y) % 2 === 0 ? "#f0f0f0" : `rgb(${(x * 37) % 255}, ${(y * 53) % 255}, 40)`; c.fillRect(x, y, 1, 1); }
    }),
    await pictureUrl(20, 16, (c) => { const g = c.createLinearGradient(0, 0, 20, 0); g.addColorStop(0, "#102040"); g.addColorStop(1, "#e0a060"); c.fillStyle = g; c.fillRect(0, 0, 20, 16); }),
    await pictureUrl(20, 16, (c) => { c.fillStyle = "#808080"; c.fillRect(0, 0, 20, 16); }),
    await pictureUrl(24, 18, (c) => { c.fillStyle = "#101010"; c.fillRect(0, 0, 24, 18); c.fillStyle = "#f0f0f0"; c.fillRect(4, 4, 10, 8); c.beginPath(); c.arc(18, 9, 4, 0, Math.PI * 2); c.fill(); }),
  ];
}

const PHOTO_COLUMNS: ColumnSpec[] = [{ name: "id", sql: "INTEGER" }, { name: "photo", sql: "VARCHAR" }, { name: "label", sql: "VARCHAR" }, { name: "w", sql: "DOUBLE" }];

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
  ["image-blur", { column: ["photo"], method: "box", size: 3, output: "replace" }],
  ["image-edges", { column: ["photo"], method: "canny", output: "numbers", features: ["white_fraction", "sharpness", "histogram_8"] }],
  ["image-augment", { column: ["photo"], flipHorizontal: true, flipVertical: true, rotationRange: 20, brightnessRange: 0.2, cropFraction: 0.8, randomSeed: 5 }],
  ["image-normalize", { column: ["photo"], channelMeans: [0.5, 0.5, 0.5], channelStds: [0.25, 0.25, 0.25] }],
  ["image-quality-check", { column: ["photo"], varianceThreshold: 500, mode: "flag" }],
  ["image-quality-check", { column: ["photo"], varianceThreshold: 500, mode: "remove" }],
  ["image-resize", { column: ["photo"], targetHeight: 8, targetWidth: 10, channels: 3, method: "bilinear" }],
  ["image-resize", { column: ["photo"], targetHeight: 6, targetWidth: 6, channels: 1, method: "nearest" }],
];

async function pictures(engine: EngineHandle, out: Record<string, unknown>): Promise<void> {
  const made = await makePictures();
  const rows: CellValue[][] = [[1, made[0], "a", 0.5], [2, made[1], "b", 1.5], [3, made[2], "a", 2.5], [4, made[3], "b", 3.5], [5, "not-a-picture", "a", 4.5], [6, null, "b", 5.5], [7, made[0], "a", 6.5]];
  const t = await makeTable(engine, PHOTO_COLUMNS, rows);
  for (const [id, params] of VISION) {
    const label = `${id} ${JSON.stringify(params).slice(0, 70)}`;
    await check(label, async () => {
      const r = await parity(engine, t, id, params);
      if (id === "image-resize" && JSON.stringify(r.folded.metadata) !== JSON.stringify({ imageShape: [params.targetHeight, params.targetWidth, params.channels] })) throw new Error(`the shape for the model builder: ${JSON.stringify(r.folded.metadata)}`);
      return `${r.made} pictures stored, fold ${r.foldMs} ms, step ${r.stepMs} ms`;
    });
  }
  // a bigger table, to see what the page takes
  const many: CellValue[][] = Array.from({ length: 300 }, (_, i) => [i, made[i % 4], i % 2 ? "a" : "b", i / 4]);
  const big = await makeTable(engine, PHOTO_COLUMNS, many);
  const timing: Record<string, unknown> = {};
  for (const [id, params] of [VISION[0], VISION[3], VISION[8], VISION[15]]) {
    await check(`300 pictures: ${id}`, async () => {
      const r = await parity(engine, big, id, params);
      timing[id] = { foldMs: r.foldMs, stepMs: r.stepMs, stored: r.made };
      return `${r.made} pictures stored, fold ${r.foldMs} ms, step ${r.stepMs} ms`;
    });
  }
  out.timing300 = timing;
}

// ------------------------------------------------------------------------------------------------------------------------------------------------------------------ the person's code
async function customCode(engine: EngineHandle, python: boolean): Promise<void> {
  const t = await makeTable(
    engine,
    [{ name: "id", sql: "INTEGER" }, { name: "name", sql: "VARCHAR" }, { name: "score", sql: "DOUBLE" }, { name: "tag", sql: "VARCHAR" }],
    [[1, "ada", 1.5, "x"], [2, "grace", 0.5, null], [3, "linus", 2.25, "y"], [4, "", 3, "x"], [5, "margaret", null, "z"]],
  );
  await check("custom code, JavaScript in the real sandbox worker: filter and add columns", async () => {
    const r = await parity(engine, t, "custom-code", { language: "javascript", code: "return hubData.filter((r) => r.score !== null && r.score > 1).map((r) => ({ ...r, double: r.score * 2, shout: r.name.toUpperCase() }));" });
    if (r.sql.rows.length !== 3) throw new Error(`${r.sql.rows.length} rows`);
    return `fold ${r.foldMs} ms, step ${r.stepMs} ms`;
  });
  await check("custom code, JavaScript: a summary that does not look like the table", async () => {
    const r = await parity(engine, t, "custom-code", { language: "javascript", code: "const by = {}; for (const r of hubData) by[r.tag ?? 'none'] = (by[r.tag ?? 'none'] ?? 0) + 1; return Object.entries(by).map(([tag, n]) => ({ tag, n }));" });
    if (JSON.stringify(r.sql.columns.map((c) => c.name)) !== JSON.stringify(["tag", "n"])) throw new Error(`the code did not run: ${JSON.stringify(r.sql.columns.map((c) => c.name))}`);
  });
  await check("custom code that throws is the step's failure, the same way", async () => {
    const r = await parity(engine, t, "custom-code", { language: "javascript", code: "throw new Error('no good');" });
    if (r.folded.assertionPassed !== false || !/no good/.test(String(r.folded.notes?.[0]))) throw new Error(`notes ${JSON.stringify(r.folded.notes)}, passed ${String(r.folded.assertionPassed)}`);
  });
  await check("custom code, JavaScript: a result of 250,000 values is a table of the engine, equal to the step's", async () => {
    // 2,500 rows of 100 columns: above the 200,000 values a query holds (D-64), so the fold writes the result into the engine as a table
    const r = await parity(engine, t, "custom-code", { language: "javascript", code: "return Array.from({ length: 2500 }, (_, i) => { const r = { id: i }; for (let c = 0; c < 99; c++) r['c' + c] = (i * (c + 1)) / 7; return r; });" });
    if (r.sql.rows.length !== 2500 || r.sql.columns.length !== 100) throw new Error(`${r.sql.rows.length} rows, ${r.sql.columns.length} columns`);
    if (!/fold_p_/.test(r.folded.sql)) throw new Error(`the query does not read a table of the engine: ${r.folded.sql.slice(0, 120)}`);
    return `fold ${r.foldMs} ms, step ${r.stepMs} ms`;
  });
  await check("custom code whose result cannot be a query runs once, not once in the fold and once in memory", async () => {
    // a text with a NUL in it: a query cannot say it, so the fold refuses after the code ran, and the step in memory takes the run that was held
    const channel = new BroadcastChannel(`afc-${runId}`);
    let runs = 0;
    channel.onmessage = () => void (runs += 1);
    try {
      const s = stepOf("custom-code", { language: "javascript", code: `new BroadcastChannel('afc-${runId}').postMessage(1); return hubData.map((r) => ({ ...r, mark: 'a\\u0000b' + r.id }));` });
      await clearStore();
      const folded = await foldTypedStep(s, `SELECT * FROM ${t.name}`, engine);
      if (folded) throw new Error("the fold did not refuse: the check does not test what it says");
      const fitted = await PipelineRunner.fitTransform(pipelineOf([s]), t.df);
      await new Promise((resolve) => setTimeout(resolve, 300));
      if (fitted.failedStepId) throw new Error(`the step failed: ${JSON.stringify(fitted.stepNotes?.[s.id]?.messages)}`);
      const mark = fitted.df.columns.find((c) => c.name === "mark");
      if (!mark || mark.values[0] !== "a\u0000b1") throw new Error(`the table is not what the code made: ${JSON.stringify(mark?.values)}`);
      if (runs !== 1) throw new Error(`the code ran ${runs} times`);
    } finally {
      channel.close();
    }
  });
  if (python) {
    await check("custom code, Python in Pyodide (from its CDN): a column added to some rows", async () => {
      const r = await parity(engine, t, "custom-code", { language: "python", code: "df = [dict(r, length=len(r['name'])) for r in df if r['id'] % 2 == 1]" });
      // the two runs failing the same way would also be equal: the table must be what the code made
      const names = r.sql.columns.map((c) => c.name);
      if (!names.includes("length") || r.sql.rows.length !== 3) throw new Error(`the Python did not run: columns ${JSON.stringify(names)}, ${r.sql.rows.length} rows, notes ${JSON.stringify(r.folded.notes)}`);
      return `fold ${r.foldMs} ms, step ${r.stepMs} ms`;
    });
  }
}

// ------------------------------------------------------------------------------------------------------------------------------------------------------------------ the types
async function schema(engine: EngineHandle): Promise<void> {
  const t = await makeTable(engine, [{ name: "id", sql: "INTEGER" }, { name: "price", sql: "DOUBLE" }, { name: "name", sql: "VARCHAR" }, { name: "big", sql: "BIGINT" }], [[1, 1.5, "a", 10], [2, null, "b", 20], [3, 2.5, "", null]]);
  await check("schema discovery: whole numbers become decimals", async () => {
    const r = await parity(engine, t, "schema-discovery", {});
    const typed = await engine.query(`SELECT typeof("id") AS a, typeof("big") AS b, typeof("price") AS c FROM (${r.folded.sql}) LIMIT 1`);
    if (JSON.stringify(typed.rows[0]) !== JSON.stringify(["DOUBLE", "DOUBLE", "DOUBLE"])) throw new Error(`types ${JSON.stringify(typed.rows[0])}`);
  });
  const texts = await makeTable(engine, [{ name: "id", sql: "INTEGER" }, { name: "n", sql: "VARCHAR" }, { name: "code", sql: "VARCHAR" }], [[1, "10", "007"], [2, "2.50", "010"], [3, null, "123"], [4, "-3", "9"]]);
  await check("schema discovery: a text of plain numbers becomes numbers, a code with leading zeros stays text", async () => {
    const r = await parity(engine, texts, "schema-discovery", {});
    const typed = await engine.query(`SELECT typeof("n") AS a, typeof("code") AS b FROM (${r.folded.sql}) LIMIT 1`);
    if (JSON.stringify(typed.rows[0]) !== JSON.stringify(["DOUBLE", "VARCHAR"])) throw new Error(`types ${JSON.stringify(typed.rows[0])}`);
  });
}

// ------------------------------------------------------------------------------------------------------------------------------------------------------------------ dates as a fold's result (D-65)
async function dates(engine: EngineHandle): Promise<void> {
  const t = await makeTable(
    engine,
    [{ name: "id", sql: "INTEGER" }, { name: "name", sql: "VARCHAR" }, { name: "score", sql: "DOUBLE" }, { name: "tag", sql: "VARCHAR" }],
    [[1, "ada", 1.5, "x"], [2, "grace", 0.5, null], [3, "linus", 2.25, "y"], [4, "", 3, "x"], [5, "margaret", null, "z"]],
  );
  const typesOf = async (sql: string, names: string[]) => (await engine.query(`SELECT ${names.map((n, i) => `typeof("${n}") AS t${i}`).join(", ")} FROM (${sql}) LIMIT 1`)).rows[0];
  await check("custom code that returns dates: a column of days is a DATE, one of moments a TIMESTAMP, the moments the step's", async () => {
    const code = "return hubData.map((r) => ({ ...r, when: r.id % 2 ? '2024-03-0' + r.id : '2024-03-0' + r.id + ' 10:11:12', gone: r.id === 4 ? null : '2023-12-31' }));";
    const r = await parity(engine, t, "custom-code", { language: "javascript", code });
    const typed = await typesOf(r.folded.sql, ["when", "gone"]);
    if (JSON.stringify(typed) !== JSON.stringify(["TIMESTAMP", "DATE"])) throw new Error(`types ${JSON.stringify(typed)}`);
    return `fold ${r.foldMs} ms, step ${r.stepMs} ms`;
  });
  await check("custom code that returns a text no date reader reads, called a date by the inference, runs once and stays in memory", async () => {
    const channel = new BroadcastChannel(`afd-${runId}`);
    let runs = 0;
    channel.onmessage = () => void (runs += 1);
    try {
      const s = stepOf("custom-code", { language: "javascript", code: `new BroadcastChannel('afd-${runId}').postMessage(1); return hubData.map((r) => ({ ...r, room: 'Room ' + r.id }));` });
      const folded = await foldTypedStep(s, `SELECT * FROM ${t.name}`, engine);
      if (folded) throw new Error("the fold did not refuse: the check does not test what it says");
      const fitted = await PipelineRunner.fitTransform(pipelineOf([s]), t.df);
      await new Promise((resolve) => setTimeout(resolve, 300));
      if (fitted.failedStepId) throw new Error(`the step failed: ${JSON.stringify(fitted.stepNotes?.[s.id]?.messages)}`);
      if (fitted.df.columns.find((c) => c.name === "room")?.type !== "datetime") throw new Error("the step did not read the text as a date: the check does not test what it says");
      if (runs !== 1) throw new Error(`the code ran ${runs} times`);
    } finally {
      channel.close();
    }
  });
  const texts = await makeTable(engine, [{ name: "id", sql: "INTEGER" }, { name: "start", sql: "VARCHAR" }, { name: "finish", sql: "VARCHAR" }], [[1, "2024-01-05", "2024-02-29"], [2, "2024-01-31", "2024-01-07 08:30"], [3, null, "2024-03-01"], [4, "2023-12-31 23:59", ""]]);
  await check("parse values as dates: the dates are the step's, written as dates", async () => {
    const r = await parity(engine, texts, "parse-values", { columns: ["start", "finish"], kind: "date" });
    const typed = await typesOf(r.folded.sql, ["start", "finish"]);
    if (JSON.stringify(typed) !== JSON.stringify(["TIMESTAMP", "TIMESTAMP"])) throw new Error(`types ${JSON.stringify(typed)}`);
  });
  await check("schema discovery: columns of days and moments written as text are called dates, and are dates in the engine", async () => {
    const r = await parity(engine, texts, "schema-discovery", {});
    const typed = await typesOf(r.folded.sql, ["start", "finish"]);
    if (JSON.stringify(typed) !== JSON.stringify(["TIMESTAMP", "TIMESTAMP"])) throw new Error(`types ${JSON.stringify(typed)}`);
  });
  const days = await makeTable(engine, [{ name: "id", sql: "INTEGER" }, { name: "day", sql: "DATE" }, { name: "at", sql: "TIMESTAMP" }], [[1, "2024-01-05", "2024-01-05 10:11:12"], [2, "2024-01-06", "2024-01-06 00:00:00"], [3, null, "2024-01-07 23:59:59"]]);
  await check("schema discovery: columns the engine holds as dates stay dates", async () => {
    const r = await parity(engine, days, "schema-discovery", {});
    const typed = await typesOf(r.folded.sql, ["day", "at"]);
    if (JSON.stringify(typed) !== JSON.stringify(["DATE", "TIMESTAMP"])) throw new Error(`types ${JSON.stringify(typed)}`);
  });
}

// ------------------------------------------------------------------------------------------------------------------------------------------------------------------ D-66
/** What a Schema column labelled a date or text, a column labelled `unknown`, a run on the columns a step reads and a result of more than 20,000,000 values do in a real browser. */
async function d66(engine: EngineHandle, big: boolean): Promise<void> {
  const typesOf = async (sql: string, names: string[]) => (await engine.query(`SELECT ${names.map((n, i) => `typeof("${n}") AS t${i}`).join(", ")} FROM (${sql}) LIMIT 1`)).rows[0];
  const numbers = await makeTable(engine, [{ name: "id", sql: "INTEGER" }, { name: "n", sql: "VARCHAR" }], [[1, "12"], [2, "2024-01-05"], [3, "7.5"], [4, "1700000000000"], [5, null], [6, "next week"]]);
  await check("schema discovery: numbers written as text, called dates, are empty and counted; the column is dates in the engine", async () => {
    const r = await parity(engine, numbers, "schema-discovery", { overrideTypes: { n: "datetime" } });
    const typed = await typesOf(r.folded.sql, ["n"]);
    if (!/^(DATE|TIMESTAMP)$/.test(String(typed[0]))) throw new Error(`type ${JSON.stringify(typed)}`);
    if (!r.folded.notes?.some((n) => /"n": 4 values failed cast to datetime/.test(n))) throw new Error(`notes ${JSON.stringify(r.folded.notes)}`);
    if (r.sql.rows.filter((row) => row[1] !== null).length !== 1) throw new Error("what is no date is not empty");
  });
  const decimals = await makeTable(engine, [{ name: "x", sql: "DOUBLE" }, { name: "ok", sql: "BOOLEAN" }, { name: "none", sql: "DOUBLE" }], [[5, true, null], [2.5, false, null], [null, null, null], [-0.5, true, null]]);
  await check("schema discovery: numbers and truth values called text are the step's text ('5', not '5.0'), and a column with nothing in it is not called unknown", async () => {
    const r = await parity(engine, decimals, "schema-discovery", { overrideTypes: { x: "string", ok: "string", none: "unknown" } });
    const typed = await typesOf(r.folded.sql, ["x", "ok", "none"]);
    if (JSON.stringify(typed) !== JSON.stringify(["VARCHAR", "VARCHAR", "DOUBLE"])) throw new Error(`types ${JSON.stringify(typed)}`);
    if (JSON.stringify(r.sql.rows.map((row) => row[0])) !== JSON.stringify(["5", "2.5", null, "-0.5"])) throw new Error(`text ${JSON.stringify(r.sql.rows.map((row) => row[0]))}`);
  });
  const rooms = await makeTable(engine, [{ name: "id", sql: "INTEGER" }, { name: "room", sql: "VARCHAR" }], [[1, "Room 5"], [2, "Room 6"]]);
  await check("schema discovery: a column of 'Room 5' (a date to a browser, none to the steps) is left as it was, with the note", async () => {
    const r = await parity(engine, rooms, "schema-discovery", {});
    const typed = await typesOf(r.folded.sql, ["room"]);
    if (typed[0] !== "VARCHAR" || !r.folded.notes?.some((n) => /Left as they were.*room/.test(n))) throw new Error(`type ${JSON.stringify(typed)}, notes ${JSON.stringify(r.folded.notes)}`);
  });
  await check("a result with a line of 3,000,000 characters (the engine's own limit for a line of a file is 2 MB) is written whole, quotes, commas and line breaks as they were (D-66)", async () => {
    const pattern = 'ab"c,d\ne\r\nf \u00fc\u{1F600} ';
    const longText = pattern.repeat(Math.round(3_000_000 / pattern.length));
    const name = await storeColumns(engine, [{ name: "t", type: "string", values: ["short", longText, null, ""] }], 4);
    if (!name) throw new Error("the engine did not take the result");
    try {
      const r = await engine.query(`SELECT length(t), length(replace(t, '"', '')), length(replace(t, ',', '')), length(replace(t, chr(10), '')), length(replace(t, chr(13), '')) FROM "${name}" WHERE length(t) > 1000`);
      const count = (ch: string) => [...longText].filter((c) => c === ch).length;
      const want = [[...longText].length, [...longText].length - count('"'), [...longText].length - count(","), [...longText].length - count("\n"), [...longText].length - count("\r")];
      const got = r.rows[0]?.map((v) => Number(v));
      if (JSON.stringify(got) !== JSON.stringify(want)) throw new Error(`the long text: ${JSON.stringify(got)} instead of ${JSON.stringify(want)}`);
      const rows = await engine.query(`SELECT count(*), count(t) FROM "${name}"`);
      if (Number(rows.rows[0][0]) !== 4 || Number(rows.rows[0][1]) !== 3) throw new Error(`rows ${JSON.stringify(rows.rows[0])}`);
    } finally {
      await engine.query(`DROP TABLE IF EXISTS "${name}"`);
    }
  });
  await check("sentence embedding on a table with other columns: the model runs once when the fold cannot write what it made, the step in memory takes that run", async () => {
    const embedded: number[] = [];
    (globalThis as Record<string, unknown>)["HF"] = {
      env: { backends: {} },
      pipeline: async () => async (batch: string[]) => {
        embedded.push(batch.length);
        return batch.map((text) => ({ data: Float32Array.from({ length: 400 }, (_, j) => (text.length * 7 + j * 3) % 17) }));
      },
    };
    try {
      const rows: CellValue[][] = Array.from({ length: 600 }, (_, i) => [i, `document number ${i} ${"x".repeat(i % 9)}`, i / 4]);
      const t = await makeTable(engine, [{ name: "id", sql: "INTEGER" }, { name: "doc", sql: "VARCHAR" }, { name: "w", sql: "DOUBLE" }], rows);
      // an engine that cannot be written into: 600 texts of 400 numbers are more values than a query holds, so the fold ran the model and cannot write what it made
      const hostile = Object.create(engine, { registerFile: { value: async () => Promise.reject(new Error("the engine cannot take the file")) } }) as EngineHandle;
      const s = stepOf("sentence-embed", { column: ["doc"], normalize: false });
      dropHeld();
      if (await foldTypedStep(s, `SELECT * FROM ${t.name}`, hostile)) throw new Error("the fold did not refuse: the check does not test what it says");
      const ranInFold = embedded.reduce((a, b) => a + b, 0);
      if (ranInFold !== 600) throw new Error(`the fold embedded ${ranInFold} texts, not 600`);
      const fitted = await PipelineRunner.fitTransform(pipelineOf([s]), t.df);
      if (fitted.failedStepId) throw new Error(`the step failed: ${JSON.stringify(fitted.stepNotes?.[s.id]?.messages)}`);
      const total = embedded.reduce((a, b) => a + b, 0);
      if (total !== 600) throw new Error(`the model ran on ${total} texts, not 600: the step in memory ran it again`);
      const names = fitted.df.columns.map((c) => c.name);
      if (names.length !== 402 || names[0] !== "id" || names[1] !== "w" || names[2] !== "embed_0") throw new Error(`columns ${JSON.stringify(names.slice(0, 4))} (${names.length})`);
    } finally {
      delete (globalThis as Record<string, unknown>)["HF"];
      dropHeld();
    }
  });
  if (big) {
    await check("a result of 30,000,000 values is written into a table of the engine, as a CSV the engine reads (D-66)", async () => {
      const n = 30_000_000;
      const values = new Float64Array(n);
      for (let i = 0; i < n; i++) values[i] = i * 1.5;
      const t0 = performance.now();
      const name = await storeColumns(engine, [{ name: "x", type: "float64", values: values as unknown as number[] }], n, { budget: 1 });
      const written = ms(t0);
      if (!name) throw new Error("the engine did not take the result");
      const r = await engine.query(`SELECT count(*), max(x), min(x) FROM "${name}"`);
      await engine.query(`DROP TABLE IF EXISTS "${name}"`);
      if (Number(r.rows[0][0]) !== n || Number(r.rows[0][1]) !== (n - 1) * 1.5 || Number(r.rows[0][2]) !== 0) throw new Error(`the table: ${JSON.stringify(r.rows[0])}`);
      return `${n} values in ${written} ms (${Math.round(written / (n / 1e6))} ms for every million)`;
    });
  }
}

/** Sentence Embedding with the real language model, which the page downloads (the unit tests use a small stand-in for it). */
async function sentence(engine: EngineHandle): Promise<void> {
  const t = await makeTable(
    engine,
    [{ name: "id", sql: "INTEGER" }, { name: "doc", sql: "VARCHAR" }, { name: "w", sql: "DOUBLE" }],
    [[1, "The cat sat on the mat.", 0.5], [2, "A dog barked at the mailman.", 1.5], [3, "", 2.5], [4, "Stocks fell sharply on Monday.", 3.5], [5, "The cat sat on the mat.", 4.5]],
  );
  await check("sentence embedding with the real MiniLM, downloaded by the page", async () => {
    const r = await parity(engine, t, "sentence-embed", { column: ["doc"], pooling: "mean", normalize: true, batchSize: 2 });
    const dimension = (r.folded.state as { dimension?: number } | undefined)?.dimension;
    if (dimension !== 384) throw new Error(`dimension ${String(dimension)}, not 384`);
    if (r.sql.columns.length !== 2 + 384) throw new Error(`${r.sql.columns.length} columns`);
    return `dimension 384, fold ${r.foldMs} ms, step ${r.stepMs} ms`;
  });
}

async function main() {
  const python = new URLSearchParams(location.search).get("python") !== "0";
  const model = new URLSearchParams(location.search).get("model") === "1";
  const big = new URLSearchParams(location.search).get("big") === "1";
  const report: Record<string, unknown> = { agent: navigator.userAgent, offscreenCanvas: typeof OffscreenCanvas, opfs: typeof navigator.storage?.getDirectory };
  let engine: EngineHandle | undefined;
  try {
    progress("starting the engine");
    const t0 = performance.now();
    baseline = new Set(await storeNames());
    // the desktop's window hands over the engine it runs on (the native one); a browser opens the DuckDB-WASM one
    const given = (globalThis as unknown as { __asyncFoldEngine?: EngineHandle }).__asyncFoldEngine;
    engine = given ?? (await createEngine());
    report.engine = given ? "given" : "duckdb-wasm";
    report.engineMs = ms(t0);
    await customCode(engine, python);
    await schema(engine);
    await dates(engine);
    await d66(engine, big);
    if (model) await sentence(engine);
    await pictures(engine, report);
    await clearStore();
  } catch (error) {
    report.error = `${(error as Error)?.message ?? ""}\n${(error as Error)?.stack ?? error}`.slice(0, 1500);
  }
  for (const name of made) await engine?.query(`DROP TABLE IF EXISTS ${name}`).catch(() => undefined);
  report.checks = checks;
  (globalThis as unknown as { __asyncFoldReport?: unknown }).__asyncFoldReport = report;
  await fetch("/report", { method: "POST", body: JSON.stringify(report) }).catch(() => undefined);
}
void main();
