// A code step that reads several datasets and produces several, by name. The promises: the ports follow the settings (and
// a wire to a port that isn't there is refused); the script sees its inputs as one keyed object and returns one keyed
// object; each output is a dataset of its own that later runs add to; what was trusted includes the names, but a step
// without any keeps exactly the trust it had; and a script that returns the wrong shape gets a message saying what to return.

import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../../helpers/localStorageShim";
import { installOpfsShim, uninstallOpfsShim } from "../../helpers/opfsShim";
import type { EngineHandle, EngineQueryResult } from "../../../lib/dataHub/engine/types";
import type { DatasetAsset } from "../../../lib/dataHub/model/types";
import type { ArtifactReference, ExecuteContext, PipelineNode } from "../../../lib/pipelines/types";
import type { RunCodeAdapterConfig } from "../../../lib/pipelines/adapters/runCodeAdapter";
import { runCodeInWorker, type CodeRuntime, type CodeWorkerLike } from "../../../lib/pipelines/ml/codeRun";
import { codeContentHash, isCodeTrusted, withPreamble } from "../../../lib/pipelines/code/codeSnapshot";
import { readCodeOutputs } from "../../../lib/pipelines/adapters/runCodeAdapter";
import { runCodeAdapterConfigSchema } from "../../../lib/pipelines/schemas";

type Reply = Record<string, unknown>;
interface FakeWorker extends CodeWorkerLike {
  runs: Record<string, unknown>[];
  terminated: boolean;
}

function fakeCodeWorker(onRun: (message: Record<string, unknown>) => Reply[] | "hang") {
  const workers: FakeWorker[] = [];
  const factory = (runtime: CodeRuntime): CodeWorkerLike => {
    void runtime;
    const worker: FakeWorker = {
      runs: [],
      terminated: false,
      onmessage: null,
      onerror: null,
      postMessage(message: unknown) {
        const m = message as Record<string, unknown>;
        worker.runs.push(m);
        const replies = onRun(m);
        if (replies === "hang") return;
        queueMicrotask(() => replies.forEach((r) => worker.onmessage?.({ data: { id: m.id, ...r } })));
      },
      terminate() {
        worker.terminated = true;
      },
    };
    workers.push(worker);
    queueMicrotask(() => worker.onmessage?.({ data: { type: "ready" } }));
    return worker;
  };
  return { factory, workers };
}

const returns = (data: unknown) => (): Reply[] => [{ type: "result", data }, { type: "done" }];

function tableEngine(): EngineHandle {
  // Two different tables so an input mix-up would show: the table registered last under a name wins by SQL text.
  const tables = new Map<string, { headers: string[]; rows: (string | number)[][] }>();
  const cell = (s: string): string | number => (s !== "" && !Number.isNaN(Number(s)) ? Number(s) : s);
  return {
    query: async (sql: string): Promise<EngineQueryResult> => {
      for (const [name, table] of tables) if (sql.includes(name)) return { columns: table.headers.map((n) => ({ name: n, type: "Utf8" })), rowCount: table.rows.length, rows: table.rows };
      return { columns: [], rowCount: 0, rows: [] };
    },
    queryArrow: async () => ({ columns: [], rowCount: 0 }),
    registerFile: async (name, file) => {
      const lines = (await file.text()).trim().split("\n");
      tables.set(name, { headers: lines[0].split(","), rows: lines.slice(1).map((l) => l.split(",").map(cell)) });
    },
    registerFileURL: async () => {},
    readFile: async () => new Uint8Array(),
    dropFile: async () => {},
    close: async () => {},
  };
}

async function freshEnv() {
  (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
  vi.resetModules();
  await import("../../../lib/dataHub/formats/index");
  await import("../../../lib/pipelines/adapters/index");
  const projectStore = await import("../../../lib/project-store");
  const { useDatasetStore } = await import("../../../lib/dataHub/store/datasetStore");
  const opfs = await import("../../../lib/dataHub/storage/opfs");
  const { runCodeAdapter } = await import("../../../lib/pipelines/adapters/runCodeAdapter");
  const registry = await import("../../../lib/pipelines/adapters/registry");
  const { validatePipelineGraph } = await import("../../../lib/pipelines/graph/validate");
  await projectStore.initProjectStore();
  projectStore.setActiveProjectId("proj-1");
  await useDatasetStore.getState().load("proj-1");
  return { projectStore, useDatasetStore, opfs, runCodeAdapter, registry, validatePipelineGraph };
}
type Env = Awaited<ReturnType<typeof freshEnv>>;

async function addDataset(env: Env, name: string, csvText: string): Promise<ArtifactReference> {
  const dataset = await env.useDatasetStore.getState().addDataset({ name, kind: "tabular", origin: "data_hub" });
  const stored = await env.opfs.putBlob("proj-1", new File([csvText], "data.csv", { type: "text/csv" }));
  const asset: DatasetAsset = {
    treeId: "", path: "data.csv", parentPath: "", name: "data.csv", nameLower: "data.csv", kind: "file", role: "primary", formatId: "csv",
    blob: { hash: stored.hash, size: stored.size, contentType: "text/csv" }, addedAt: Date.now(),
  };
  const version = await env.useDatasetStore.getState().addVersion(dataset.id, {
    createdBy: "import", assets: [asset], primaryAssetPath: "data.csv", stats: { fileCount: 1, totalBytes: stored.size, rowCount: 2, columnCount: 2 },
  });
  return { kind: "Dataset", projectId: "proj-1", assetId: dataset.id, versionId: version.id };
}

const trust = async (config: Omit<RunCodeAdapterConfig, "trust">): Promise<RunCodeAdapterConfig> => ({ ...config, trust: { codeHash: await codeContentHash(config), trustedAt: 1 } });

const multi: Omit<RunCodeAdapterConfig, "trust"> = {
  projectId: "proj-1", runtime: "javascript", code: "return { output: data, summary: [{ n: data.length + inputs.lookup.length }] };", source: { origin: "inline" }, params: {}, timeoutSec: 30,
  inputNames: ["lookup"], outputNames: ["summary"],
};

function ctxFor(config: RunCodeAdapterConfig, inputs: Record<string, ArtifactReference>, worker: (runtime: CodeRuntime) => CodeWorkerLike, extra: Partial<ExecuteContext<RunCodeAdapterConfig>> = {}): ExecuteContext<RunCodeAdapterConfig> {
  return { projectId: "proj-1", definitionId: "def-1", runId: "run-1", nodeId: "node-1", attemptId: "a1", config, inputs, runtimeServices: { engine: tableEngine(), codeWorkerFactory: worker }, ...extra };
}

describe("a code step's ports follow its settings", () => {
  it("has data in and output out, plus one port per name", async () => {
    const env = await freshEnv();
    const plain = env.registry.portsOf("code.runScript", { inputNames: undefined, outputNames: undefined })!;
    expect(plain.inputs.map((p) => p.name)).toEqual(["data"]);
    expect(plain.outputs.map((p) => p.name)).toEqual(["output"]);
    const named = env.registry.portsOf("code.runScript", multi)!;
    expect(named.inputs.map((p) => `${p.name}:${p.kind}:${p.required}`)).toEqual(["data:Dataset:true", "lookup:Dataset:true"]);
    expect(named.outputs.map((p) => `${p.name}:${p.kind}`)).toEqual(["output:Dataset", "summary:Dataset"]);
  });

  it("accepts wires to those ports and refuses one to a port that isn't there", async () => {
    const env = await freshEnv();
    const node = (id: string, operationId: string, config: unknown): PipelineNode => ({ id, operationId, operationVersion: 1, config, inputs: [], outputs: [] });
    const code = node("code", "code.runScript", { ...multi });
    const read = (id: string) => node(id, "dataHub.readDataset", { projectId: "proj-1", datasetId: id, policy: { policy: "latestReady" } });
    const revision = (nodes: PipelineNode[], edges: { from: string; fromPort: string; to: string; toPort: string }[]) => ({
      id: "r", projectId: "proj-1", definitionId: "d", revisionNumber: 1, contentHash: "", nodes, dependencySnapshots: [], requiredCapabilities: [], createdAt: 0,
      edges: edges.map((e) => ({ sourceNodeId: e.from, sourcePort: e.fromPort, targetNodeId: e.to, targetPort: e.toPort, kind: "data" as const })),
    });

    const ok = env.validatePipelineGraph(revision([read("a"), read("b"), code, read("c")], [
      { from: "a", fromPort: "output", to: "code", toPort: "data" },
      { from: "b", fromPort: "output", to: "code", toPort: "lookup" },
    ]));
    expect(ok.issues.filter((i) => i.severity === "error")).toEqual([]);

    const unknownPort = env.validatePipelineGraph(revision([read("a"), read("b"), code], [
      { from: "a", fromPort: "output", to: "code", toPort: "data" },
      { from: "b", fromPort: "output", to: "code", toPort: "nope" },
    ]));
    expect(unknownPort.issues.map((i) => i.message).join(" ")).toContain('has no input port "nope"');

    // A named input that is never connected is a missing required input, like "data".
    const unwired = env.validatePipelineGraph(revision([read("a"), code], [{ from: "a", fromPort: "output", to: "code", toPort: "data" }]));
    expect(unwired.issues.map((i) => i.message).join(" ")).toContain('missing a required input for port "lookup"');
  });

  it("gives nothing extra to a step that names nothing", async () => {
    const env = await freshEnv();
    expect(env.registry.portsOf("code.runScript", { projectId: "proj-1" })!.inputs).toHaveLength(1);
    expect(env.registry.portsOf("code.runScript", null)!.outputs).toHaveLength(1);
  });
});

describe("names of extra inputs and outputs", () => {
  const parse = (patch: Record<string, unknown>) => runCodeAdapterConfigSchema.safeParse({ ...multi, ...patch });

  it("takes plain identifiers", () => {
    expect(parse({ inputNames: ["lookup", "extra_2"], outputNames: ["summary", "rejects"] }).success).toBe(true);
    expect(parse({ inputNames: undefined, outputNames: undefined }).success).toBe(true);
  });

  it("refuses names the script already has, badly formed ones, repeats and too many", () => {
    for (const bad of ["data", "output", "inputs", "outputs", "params", "df", "DATA"]) expect(parse({ inputNames: [bad] }).success).toBe(false);
    expect(parse({ outputNames: ["1abc"] }).success).toBe(false);
    expect(parse({ outputNames: ["has space"] }).success).toBe(false);
    expect(parse({ outputNames: ["a-b"] }).success).toBe(false);
    expect(parse({ outputNames: ["x".repeat(32)] }).success).toBe(false);
    expect(parse({ inputNames: ["a", "A"] }).success).toBe(false);
    expect(parse({ inputNames: ["a", "b", "c", "d", "e"] }).success).toBe(false);
  });
});

describe("what was trusted", () => {
  const base = { runtime: "javascript" as const, code: "return data;" };

  it("keeps the hash of a step that names nothing, whether the names are absent or empty", async () => {
    const plain = await codeContentHash(base);
    expect(await codeContentHash({ ...base, inputNames: [], outputNames: [] })).toBe(plain);
    expect(await codeContentHash({ ...base, inputNames: undefined })).toBe(plain);
  });

  it("goes stale when a name is added, removed or changed", async () => {
    const plain = { codeHash: await codeContentHash(base), trustedAt: 1 };
    expect(await isCodeTrusted({ ...base, outputNames: ["summary"] }, plain)).toBe(false);
    const named = { codeHash: await codeContentHash({ ...base, inputNames: ["lookup"] }), trustedAt: 1 };
    expect(await isCodeTrusted({ ...base, inputNames: ["lookup"] }, named)).toBe(true);
    expect(await isCodeTrusted({ ...base, inputNames: ["other"] }, named)).toBe(false);
    expect(await isCodeTrusted(base, named)).toBe(false);
  });
});

describe("how the script sees its inputs", () => {
  it("hands JavaScript one keyed object, with data still the primary rows", () => {
    const js = withPreamble("javascript", "return data;", { n: 1 }, [], true);
    expect(js.split("\n")[0]).toBe('const inputs = hubData, data = inputs.data, params = {"n":1};');
    expect(withPreamble("javascript", "return data;", { n: 1 }).split("\n")[0]).toBe('const data = hubData, params = {"n":1};'); // unchanged without extras
  });

  it("hands Python a dict, and df is still the primary rows", () => {
    const py = withPreamble("python", "df = df", {}, [], true).split("\n");
    expect(py.slice(0, 3)).toEqual(["import json as _json", "inputs = df", 'df = inputs["data"]']);
    expect(withPreamble("python", "df = df", {})).not.toContain("inputs = df");
  });

  it("sends the worker the keyed object and reads a keyed result back, for both runtimes", async () => {
    const js = fakeCodeWorker(returns({ output: [{ a: 1 }], other: [{ b: 2 }] }));
    const result = await runCodeInWorker({ runtime: "javascript", code: "x", rows: { data: [{ a: 0 }], lookup: [{ k: 1 }] }, timeoutMs: 1000, workerFactory: js.factory });
    expect(result).toEqual({ output: [{ a: 1 }], other: [{ b: 2 }] });
    expect(js.workers[0].runs[0]).toMatchObject({ hubData: { data: [{ a: 0 }], lookup: [{ k: 1 }] } });

    const py = fakeCodeWorker(() => [{ type: "data-result", data: { output: [{ a: 1 }] } }, { type: "done" }]);
    const pyResult = await runCodeInWorker({ runtime: "python", code: "x", rows: { data: [{ a: 0 }], lookup: [] }, timeoutMs: 1000, workerFactory: py.factory });
    expect(pyResult).toEqual({ output: [{ a: 1 }] });
    expect(py.workers[0].runs[0]).toMatchObject({ dataIn: { data: [{ a: 0 }], lookup: [] }, captureVar: "df" });
  });
});

describe("what a script must return", () => {
  it("accepts rows, or { output: rows }, when there is only the one output", () => {
    expect(readCodeOutputs([{ a: 1 }], [])).toEqual({ ok: true, tables: { output: [{ a: 1 }] }, ignored: [] });
    expect(readCodeOutputs({ output: [{ a: 1 }], stray: [] }, [])).toEqual({ ok: true, tables: { output: [{ a: 1 }] }, ignored: ["stray"] });
    expect(readCodeOutputs({ nothing: 1 }, [])).toMatchObject({ ok: false });
  });

  it("wants an object with an entry for every output when there are several, and says which are missing", () => {
    const ok = readCodeOutputs({ output: [{ a: 1 }], summary: [{ n: 1 }], extra: [] }, ["summary"]);
    expect(ok).toEqual({ ok: true, tables: { output: [{ a: 1 }], summary: [{ n: 1 }] }, ignored: ["extra"] });
    const array = readCodeOutputs([{ a: 1 }], ["summary"]);
    expect(array.ok || array.message).toContain("2 outputs (output, summary)");
    expect(array.ok || array.message).toContain("{ output: rows, summary: rows }");
    const missing = readCodeOutputs({ output: [{ a: 1 }] }, ["summary", "rejects"]);
    expect(missing.ok || missing.message).toContain('"summary", "rejects"');
    expect(readCodeOutputs({ output: [{ a: 1 }], summary: "not rows" }, ["summary"]).ok).toBe(false);
  });
});

describe("code.runScript with named inputs and outputs", () => {
  beforeEach(() => {
    installLocalStorageShim();
    installOpfsShim();
  });
  afterEach(() => {
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  async function setup() {
    const env = await freshEnv();
    const data = await addDataset(env, "orders", "id,total\n1,10\n2,20");
    const lookup = await addDataset(env, "regions", "id,region\n1,north\n2,south\n3,east");
    return { env, data, lookup };
  }

  it("reads both inputs by name and publishes each output as a dataset of its own", async () => {
    const { env, data, lookup } = await setup();
    const worker = fakeCodeWorker(returns({ output: [{ id: 1, total: 10 }, { id: 2, total: 20 }], summary: [{ orders: 2, regions: 3 }] }));
    const result = await env.runCodeAdapter.execute(ctxFor(await trust(multi), { data, lookup }, worker.factory));
    expect(result.ok).toBe(true);

    // The worker was given both tables, keyed by input name, and a script that reads them that way.
    const run = worker.workers[0].runs[0] as { code: string; hubData: Record<string, unknown[]> };
    expect(Object.keys(run.hubData)).toEqual(["data", "lookup"]);
    expect(run.hubData.data).toEqual([{ id: 1, total: 10 }, { id: 2, total: 20 }]);
    expect(run.hubData.lookup).toHaveLength(3);
    expect(run.code.startsWith("const inputs = hubData, data = inputs.data, params = {};")).toBe(true);

    // Two outputs, two datasets.
    expect(Object.keys(result.outputs)).toEqual(["output", "summary"]);
    expect(result.outputs.output.assetId).not.toBe(result.outputs.summary.assetId);
    const names = Object.values(env.useDatasetStore.getState().datasets).map((d) => d.name);
    expect(names).toContain("orders (code)");
    expect(names).toContain("orders (code · summary)");
    expect(result.diagnostics[0]).toContain("and 1 more input(s)");
    expect(result.diagnostics[0]).toContain("output: 2 row(s), 2 column(s); summary: 1 row(s), 2 column(s)");
  });

  it("leaves every input untouched, and records where each output came from", async () => {
    const { env, data, lookup } = await setup();
    const before = [data, lookup].map((d) => env.useDatasetStore.getState().datasets[d.assetId!].versionCount);
    const result = await env.runCodeAdapter.execute(ctxFor(await trust(multi), { data, lookup }, fakeCodeWorker(returns({ output: [{ a: 1 }], summary: [{ b: 2 }] })).factory));
    expect([data, lookup].map((d) => env.useDatasetStore.getState().datasets[d.assetId!].versionCount)).toEqual(before);
    const lineage = env.projectStore.getAsset(result.outputs.summary.versionId!, "proj-1")!;
    expect(lineage.inputs).toEqual(expect.arrayContaining([data.versionId, lookup.versionId]));
  });

  it("adds a version to the same output datasets the next time it runs", async () => {
    const { env, data, lookup } = await setup();
    const config = await trust(multi);
    const worker = fakeCodeWorker(returns({ output: [{ a: 1 }], summary: [{ b: 2 }] }));
    const first = await env.runCodeAdapter.execute(ctxFor(config, { data, lookup }, worker.factory, { runId: "run-1" }));
    const second = await env.runCodeAdapter.execute(ctxFor(config, { data, lookup }, worker.factory, { runId: "run-2" }));
    expect(second.outputs.output.assetId).toBe(first.outputs.output.assetId);
    expect(second.outputs.summary.assetId).toBe(first.outputs.summary.assetId);
    expect(second.outputs.summary.versionId).not.toBe(first.outputs.summary.versionId);
  });

  it("commits each output exactly once per run, even when the step is executed again", async () => {
    const { env, data, lookup } = await setup();
    const config = await trust(multi);
    const worker = fakeCodeWorker(returns({ output: [{ a: 1 }], summary: [{ b: 2 }] }));
    const first = await env.runCodeAdapter.execute(ctxFor(config, { data, lookup }, worker.factory));
    const again = await env.runCodeAdapter.execute(ctxFor(config, { data, lookup }, worker.factory, { attemptId: "a2" }));
    expect(again.outputs.output.versionId).toBe(first.outputs.output.versionId);
    expect(again.outputs.summary.versionId).toBe(first.outputs.summary.versionId);
  });

  it("says which input is missing before running anything", async () => {
    const { env, data } = await setup();
    const worker = fakeCodeWorker(returns({ output: [{ a: 1 }], summary: [{ b: 2 }] }));
    const result = await env.runCodeAdapter.execute(ctxFor(await trust(multi), { data }, worker.factory));
    expect(result.ok).toBe(false);
    expect(result.reason).toContain('The "lookup" input');
    expect(worker.workers).toHaveLength(0);
  });

  it("tells the script what to return when it returns the wrong shape", async () => {
    const { env, data, lookup } = await setup();
    const config = await trust(multi);
    const run = (payload: unknown) => env.runCodeAdapter.execute(ctxFor(config, { data, lookup }, fakeCodeWorker(returns(payload)).factory));
    expect((await run([{ a: 1 }])).reason).toContain("{ output: rows, summary: rows }");
    expect((await run({ output: [{ a: 1 }] })).reason).toContain('"summary"');
    expect((await run({ output: [{ a: 1 }], summary: [] })).reason).toContain('no rows for "summary"');
    expect((await run({ output: [{ a: 1 }], summary: [{ ok: 1 }, 5] })).reason).toContain('Row 2 of the "summary" output');
  });

  it("warns about an entry that isn't an output, and still succeeds", async () => {
    const { env, data, lookup } = await setup();
    const logs: string[] = [];
    const result = await env.runCodeAdapter.execute(ctxFor(await trust(multi), { data, lookup }, fakeCodeWorker(returns({ output: [{ a: 1 }], summary: [{ b: 2 }], leftover: [{ c: 3 }] })).factory, { onLog: (l, m) => void logs.push(`${l}:${m}`) }));
    expect(result.ok).toBe(true);
    expect(Object.keys(result.outputs)).toEqual(["output", "summary"]);
    expect(logs.join("\n")).toContain('returned "leftover"');
  });

  it("is unchanged for a step that names nothing: rows in, rows out", async () => {
    const { env, data } = await setup();
    const single: Omit<RunCodeAdapterConfig, "trust"> = { projectId: "proj-1", runtime: "javascript", code: "return data;", source: { origin: "inline" }, params: {}, timeoutSec: 30 };
    const worker = fakeCodeWorker(returns([{ id: 1, total: 10 }]));
    const result = await env.runCodeAdapter.execute(ctxFor(await trust(single), { data }, worker.factory));
    expect(result.ok).toBe(true);
    expect(Object.keys(result.outputs)).toEqual(["output"]);
    const run = worker.workers[0].runs[0] as { code: string; hubData: unknown };
    expect(Array.isArray(run.hubData)).toBe(true);
    expect(run.code.startsWith("const data = hubData, params = {};")).toBe(true);
  });
});
