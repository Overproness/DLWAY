// The page side of scripts/opfs-export-check.mjs: the real engine and the real export, zip and folder writers, run in a browser against a table over the cell ceiling.
// It runs on load (?rows=N) and posts what it found to /report; the script judges it.

import { createEngine } from "@/lib/dataHub/engine/duckdb";
import { buildPortableProject, type BuiltProject } from "@/lib/portable/export";
import { ENGINE_EXPORT_MAX_CELLS } from "@/lib/portable/data/exportFromEngine";
import { writeProjectZip } from "@/lib/portable/zip";
import { createBlobSink } from "@/lib/portable/blobSink";
import { readZipDirectory, entryBlob, ZipWriter } from "@/lib/dataHub/bundle/zip";
import { sha256Blob } from "@/lib/portable/sha256Stream";
import { writeTableFile } from "@/lib/export/wholeTableFile";
import { buildScript } from "@/lib/export/script";
import { buildNotebook } from "@/lib/export/notebook";
import { planWrite, readProjectIndex, writePortableProject } from "@/lib/portable/write";
import type { EngineHandle } from "@/lib/dataHub/engine/types";
import { chain, classificationHead, withNode } from "../__tests__/portable/graphs";

type Out = Record<string, unknown>;
const heapMb = () => Math.round(((performance as unknown as { memory?: { usedJSHeapSize: number } }).memory?.usedJSHeapSize ?? 0) / 1048576);
const ms = (since: number) => Math.round(performance.now() - since);
/** Tells the script where the page is, so a stop shows where. */
const step = (label: string) => void fetch(`/step?${encodeURIComponent(label)}`).catch(() => undefined);

async function diskNames(): Promise<string[]> {
  const root = await navigator.storage.getDirectory();
  const names: string[] = [];
  for await (const [name] of (root as unknown as { entries(): AsyncIterable<[string, unknown]> }).entries()) if (name.startsWith("dlway-export-")) names.push(name);
  return names;
}

const table = (rows: number) =>
  `CREATE OR REPLACE TABLE big AS SELECT ((i % 1000)::DOUBLE / 10) AS f0, random() AS f1, ((i * 7) % 101)::DOUBLE AS f2, CASE WHEN i % 3 = 0 THEN 'a' WHEN i % 3 = 1 THEN 'b' ELSE 'c' END AS label FROM range(${rows}) t(i)`;

async function sums(engine: EngineHandle, from: string): Promise<unknown[]> {
  return (await engine.query(`SELECT count(*), sum(f0), sum(f2) FROM ${from}`)).rows[0];
}

async function zipEntry(zip: Blob, path: string): Promise<Blob | null> {
  const entry = (await readZipDirectory(zip)).find((e) => e.name === path);
  return entry ? entryBlob(zip, entry) : null;
}

/** The whole project: built over the table, zipped, written into a folder, made into a script and a notebook. */
async function project(engine: EngineHandle, rows: number): Promise<Out> {
  const out: Out = { rows };
  step("building the project");
  const graph = withNode(chain(["input", { shape: "3" }], ["dense", { units: 3, activation: "softmax" }]), { id: "out", type: "output", config: classificationHead() }, ["n1"]);
  const stages: string[] = [];
  const t0 = performance.now();
  const result = await buildPortableProject({
    projectId: "p_1", projectName: "Project", design: { id: "mg_t", name: "Classifier", graph, training: { seed: 5 } },
    dataset: { name: "big", headers: ["f0", "f1", "f2", "label"], rows: [], records: [] } as never,
    wholeTable: { engine, reader: "big" }, createRun: true,
    onStage: (label: string) => void (!stages.includes(label) && !label.startsWith("Hashing the data file:") && stages.push(label)),
    now: new Date("2026-12-11T10:00:00Z"),
  });
  if (!result.ok) throw new Error(result.diagnostics.map((d) => d.message).join("; "));
  const built: BuiltProject = result;
  const reference = built.references.find((r) => r.blob)!;
  out.buildMs = ms(t0);
  out.stages = stages;
  out.reference = { path: reference.path, size: reference.size, sha256: reference.sha256, blob: !!reference.blob };
  out.opfsDuring = (await diskNames()).length;

  // the zip, read back
  step("zipping the project");
  let t = performance.now();
  const sink = createBlobSink();
  const plan = await writeProjectZip(built, sink.sink);
  const zip = sink.finish();
  out.zip = { ms: ms(t), bytes: zip.size, excluded: plan.excluded.length };
  const entry = (await zipEntry(zip, reference.path))!;
  t = performance.now();
  out.zipEntryHashMatches = (await sha256Blob(entry)) === reference.sha256;
  out.hashMs = ms(t);
  await engine.registerFile("check.parquet", entry);
  out.back = (await engine.query(`SELECT count(*), sum(f0), sum(f2), count(*) FILTER (WHERE __split IS NULL) FROM read_parquet('check.parquet')`)).rows[0];
  await engine.dropFile("check.parquet");
  out.source = await sums(engine, "big");
  out.manifestRows = (JSON.parse(new TextDecoder().decode(built.files.find((f) => f.path.endsWith("/manifest.json"))!.bytes)) as { rows: number }).rows;

  step("writing a project folder");
  // a project folder (a directory in the browser's own file system stands in for the one the person picks)
  if (typeof (window as unknown as { showDirectoryPicker?: unknown }).showDirectoryPicker === "function") {
    const root = await navigator.storage.getDirectory();
    const name = `dlway-check-project-${crypto.randomUUID()}`;
    const dir = await root.getDirectoryHandle(name, { create: true });
    try {
      t = performance.now();
      const report = await writePortableProject(dir, built, null, {});
      const folder: Out = { ms: ms(t), written: report.written.length };
      let at = dir;
      const parts = reference.path.split("/");
      for (const part of parts.slice(0, -1)) at = await at.getDirectoryHandle(part);
      const file = await (await at.getFileHandle(parts[parts.length - 1])).getFile();
      folder.bytes = file.size;
      folder.hashMatches = (await sha256Blob(file)) === reference.sha256;
      const index = await readProjectIndex(dir);
      folder.indexHash = index?.files[reference.path] === `sha256:${reference.sha256}`;
      folder.statusAfter = (await planWrite(dir, built, index)).files.find((f) => f.path === reference.path)?.status;
      out.folder = folder;
    } finally {
      await root.removeEntry(name, { recursive: true }).catch(() => undefined);
    }
  } else out.folder = null;

  step("making the script and the notebook");
  // the PyTorch script: its data file is streamed into the zip from the browser's disk
  t = performance.now();
  const script = buildScript(built, { title: "Classifier" });
  if (!script.ok) throw new Error(script.reason);
  const scriptSink = createBlobSink();
  const archive = new ZipWriter(scriptSink.sink);
  for (const file of script.files) {
    if (file.blob) await archive.addStream(file.path, file.blob.stream());
    else await archive.addBytes(file.path, file.bytes);
  }
  await archive.finish();
  const scriptZip = scriptSink.finish();
  const scriptData = await zipEntry(scriptZip, "data.parquet");
  out.script = { ms: ms(t), files: script.files.map((f) => f.path), zipBytes: scriptZip.size, dataHashMatches: scriptData ? (await sha256Blob(scriptData)) === reference.sha256 : false };

  // the notebook: the data is left out, and the notebook says so
  const notebook = buildNotebook(built, { title: "Classifier" });
  if (!notebook.ok) throw new Error(notebook.reason);
  out.notebook = { leftOut: notebook.leftOut, bytes: notebook.bytes, namesData: JSON.stringify(notebook.notebook).includes(reference.path) };

  await reference.release!();
  out.opfsAfter = (await diskNames()).length;
  return out;
}

/** What a code export writes for its script: the table's Parquet file on the browser's disk, zipped. */
async function code(engine: EngineHandle, rows: number): Promise<Out> {
  const out: Out = { rows };
  step("writing the script data file");
  const t0 = performance.now();
  const file = await writeTableFile({ engine, reader: "big" }, { name: "big", columns: ["f0", "f1", "f2", "label"], format: "parquet", maxCells: ENGINE_EXPORT_MAX_CELLS, maxBytes: 2 * 1024 ** 3, what: "script's data file" });
  out.writeMs = ms(t0);
  out.onDisk = !!file.blob;
  out.fileBytes = file.blob?.size ?? file.bytes.length;
  const sink = createBlobSink();
  const archive = new ZipWriter(sink.sink);
  await archive.addBytes("train.py", new TextEncoder().encode("print('hi')\n"));
  await archive.addStream("data.parquet", file.blob!.stream());
  await archive.finish();
  const zip = sink.finish();
  const data = (await zipEntry(zip, "data.parquet"))!;
  await engine.registerFile("check2.parquet", data);
  out.source = await sums(engine, "big");
  out.back = (await engine.query(`SELECT count(*), sum(f0), sum(f2) FROM read_parquet('check2.parquet')`)).rows[0];
  await engine.dropFile("check2.parquet");
  await file.release!();
  out.opfsAfter = (await diskNames()).length;
  return out;
}

async function main() {
  const rows = Number(new URLSearchParams(location.search).get("rows") ?? 8_000_000);
  const report: Out = { agent: navigator.userAgent, maxCells: ENGINE_EXPORT_MAX_CELLS };
  try {
    step("starting the engine");
    const t0 = performance.now();
    const engine = await createEngine();
    await engine.query(table(rows));
    report.tableMs = ms(t0);
    report.project = await project(engine, rows);
    report.code = await code(engine, rows);
    report.heapMb = heapMb();
  } catch (error) {
    // Safari's stack has no message in it
    report.error = `${(error as Error)?.message ?? ""}\n${(error as Error)?.stack ?? error}`.slice(0, 1500);
    report.storage = { getDirectory: typeof navigator.storage?.getDirectory, syncHandle: typeof FileSystemFileHandle === "undefined" ? "no FileSystemFileHandle" : "createSyncAccessHandle" in FileSystemFileHandle.prototype };
  }
  await fetch("/report", { method: "POST", body: JSON.stringify(report) });
}
void main();
