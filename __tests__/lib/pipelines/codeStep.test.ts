// The code step: snapshot/trust helpers, the dedicated-worker runner against the sandbox workers'
// message protocols (with fake workers), and the adapter that publishes what a script returns.

import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../../helpers/localStorageShim";
import { installOpfsShim, uninstallOpfsShim } from "../../helpers/opfsShim";
import type { EngineHandle, EngineQueryResult } from "../../../lib/dataHub/engine/types";
import type { DatasetAsset } from "../../../lib/dataHub/model/types";
import type { ArtifactReference, ExecuteContext } from "../../../lib/pipelines/types";
import type { RunCodeAdapterConfig } from "../../../lib/pipelines/adapters/runCodeAdapter";
import { CodeRunCancelled, runCodeInWorker, type CodeRuntime, type CodeWorkerLike } from "../../../lib/pipelines/ml/codeRun";
import { codeContentHash, collectLocalDependencies, isCodeTrusted, relativeRequires, resolveRequire, withPreamble } from "../../../lib/pipelines/code/codeSnapshot";
import { lockPackages, type LockServices } from "../../../lib/pipelines/code/lockedPackages";

type Reply = Record<string, unknown>;
interface FakeWorker extends CodeWorkerLike {
  runs: Record<string, unknown>[];
  terminated: boolean;
}

/** `onRun` gets the "run" message and returns the replies (without an id(?:, |: |\. | - )it is added), or "hang". */
function fakeCodeWorker(onRun: (message: Record<string, unknown>) => Reply[] | "hang", opts: { ready?: boolean; initError?: string } = {}) {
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
    if (opts.initError) queueMicrotask(() => worker.onmessage?.({ data: { type: "init-error", text: opts.initError } }));
    else if (opts.ready !== false) queueMicrotask(() => worker.onmessage?.({ data: { type: "ready" } }));
    return worker;
  };
  return { factory, workers };
}

const jsOk = (rows: unknown[]) => (): Reply[] => [{ type: "result", data: rows }, { type: "done" }];

describe("code snapshot helpers", () => {
  const base = { runtime: "javascript" as const, code: "return data;" };

  it("hashes the content deterministically, ignoring key order and package order", async () => {
    const a = await codeContentHash({ ...base, files: { "a.js": "1", "b.js": "2" }, packages: ["x", "y"] });
    const b = await codeContentHash({ ...base, files: { "b.js": "2", "a.js": "1" }, packages: ["y", "x"] });
    expect(a).toBe(b);
    expect(a).toMatch(/^sha256-/);
  });

  it("changes the hash when the code, a file, the runtime or a package changes", async () => {
    const original = await codeContentHash({ ...base, files: { "a.js": "1" }, packages: ["x"] });
    expect(await codeContentHash({ ...base, code: "return [];", files: { "a.js": "1" }, packages: ["x"] })).not.toBe(original);
    expect(await codeContentHash({ ...base, files: { "a.js": "2" }, packages: ["x"] })).not.toBe(original);
    expect(await codeContentHash({ ...base, runtime: "python", files: { "a.js": "1" }, packages: ["x"] })).not.toBe(original);
    expect(await codeContentHash({ ...base, files: { "a.js": "1" }, packages: ["x", "z"] })).not.toBe(original);
  });

  it("trusts exactly the code that was trusted, and nothing after it changes", async () => {
    const trust = { codeHash: await codeContentHash(base), trustedAt: 1 };
    expect(await isCodeTrusted(base, trust)).toBe(true);
    expect(await isCodeTrusted({ ...base, code: "return data.slice(1);" }, trust)).toBe(false);
    expect(await isCodeTrusted(base, undefined)).toBe(false);
  });

  it("finds relative require() calls and resolves them the way the sandbox does", () => {
    expect(relativeRequires(`const a = require("./a"); const b = require('../lib/b.js'); require("lodash"); import x from "./ignored";`)).toEqual(["./a", "../lib/b.js"]);
    const contents = { "src/main.js": "", "src/util.js": "", "src/dir/index.js": "", "top.ts": "" };
    expect(resolveRequire("src/main.js", "./util", contents)).toBe("src/util.js");
    expect(resolveRequire("src/main.js", "./dir", contents)).toBe("src/dir/index.js");
    expect(resolveRequire("src/main.js", "./top", contents)).toBe("top.ts");
    expect(resolveRequire("src/main.js", "./missing", contents)).toBeNull();
  });

  it("collects the local files a script needs through other files, once each, and reports what is missing", () => {
    const contents = {
      "main.js": 'const a = require("./a"); const b = require("./b"); const gone = require("./gone");',
      "a.js": 'module.exports = require("./b") + 1;',
      "b.js": 'module.exports = require("./a") ? 2 : 3;', // a cycle with a.js
      "unrelated.js": "",
    };
    const deps = collectLocalDependencies("main.js", contents);
    expect(Object.keys(deps.files).sort()).toEqual(["a.js", "b.js"]);
    expect(deps.unresolved).toEqual(["./gone (from main.js)"]);
  });

  it("puts the settings in front of a JavaScript script on one line, and loads Pyodide packages before Python", () => {
    const js = withPreamble("javascript", "return data;", { threshold: 0.5, label: "a\nb" });
    expect(js.split("\n")[0]).toBe('const data = hubData, params = {"threshold":0.5,"label":"a\\nb"};');
    expect(js.endsWith("return data;")).toBe(true);
    const py = withPreamble("python", "df = df", { n: 3 }, ["numpy"]);
    expect(py).toContain("import pyodide_js as _pyodide_js");
    expect(py).toContain('loadPackage(_json.loads("[\\"numpy\\"]"))');
    expect(py).toContain('params = _json.loads("{\\"n\\":3}")');
    expect(py.endsWith("df = df")).toBe(true);
  });
});

describe("runCodeInWorker", () => {
  const base = { runtime: "javascript" as const, code: "return data;", rows: [{ a: 1 }], timeoutMs: 5000 };

  it("sends a JavaScript run the way the sandbox worker expects it and returns the rows", async () => {
    const { factory, workers } = fakeCodeWorker(jsOk([{ a: 2 }]));
    const rows = await runCodeInWorker({ ...base, filename: "job.js", files: { "x.js": "1" }, workerFactory: factory });
    expect(rows).toEqual([{ a: 2 }]);
    expect(workers[0].runs[0]).toMatchObject({ type: "run", code: "return data;", filename: "job.js", hubData: [{ a: 1 }], fileContents: { "x.js": "1" } });
    expect(workers[0].terminated).toBe(true);
  });

  it("sends a Python run with the rows bound to df and reads df back", async () => {
    const { factory, workers } = fakeCodeWorker(() => [{ type: "data-result", data: [{ b: 1 }] }, { type: "done" }]);
    const rows = await runCodeInWorker({ ...base, runtime: "python", code: "df = df", workerFactory: factory });
    expect(rows).toEqual([{ b: 1 }]);
    expect(workers[0].runs[0]).toMatchObject({ type: "run", dataIn: [{ a: 1 }], dataInName: "df", captureVar: "df" });
  });

  it("rejects with the script's own error", async () => {
    const { factory } = fakeCodeWorker(() => [{ type: "error", text: "ReferenceError: nope is not defined" }, { type: "done" }]);
    await expect(runCodeInWorker({ ...base, workerFactory: factory })).rejects.toThrow("ReferenceError: nope is not defined");
  });

  it("explains a JavaScript script that returns nothing", async () => {
    const { factory } = fakeCodeWorker(() => [{ type: "done" }]);
    await expect(runCodeInWorker({ ...base, workerFactory: factory })).rejects.toThrow("end it with `return rows;`");
  });

  it("forwards console output with its level, including Python's id-less stderr lines", async () => {
    const seen: string[] = [];
    const { factory } = fakeCodeWorker(() => [
      { type: "output", text: "hello" },
      { type: "output", text: "[warn] careful" },
      { type: "output", text: "[error] bad" },
      { type: "error", id: undefined, text: "stderr line" },
      { type: "result", data: [] },
      { type: "done" },
    ]);
    await runCodeInWorker({ ...base, workerFactory: factory, onOutput: (text, level) => void seen.push(`${level}:${text}`) });
    expect(seen).toEqual(["info:hello", "warn:[warn] careful", "error:[error] bad", "warn:stderr line"]);
  });

  it("ignores messages that belong to another run", async () => {
    const { factory } = fakeCodeWorker(() => [{ type: "result", id: "someone-else", data: [{ wrong: true }] }, { type: "result", data: [{ right: true }] }, { type: "done" }]);
    expect(await runCodeInWorker({ ...base, workerFactory: factory })).toEqual([{ right: true }]);
  });

  it("stops a script that runs too long and terminates its worker", async () => {
    const { factory, workers } = fakeCodeWorker(() => "hang");
    await expect(runCodeInWorker({ ...base, timeoutMs: 30, workerFactory: factory })).rejects.toThrow("didn't finish within");
    expect(workers[0].terminated).toBe(true);
  });

  it("does not start the clock until the runtime is ready", async () => {
    const { factory } = fakeCodeWorker(() => "hang", { ready: false });
    await expect(Promise.race([runCodeInWorker({ ...base, timeoutMs: 20, workerFactory: factory }), new Promise((r) => setTimeout(() => r("still waiting"), 80))])).resolves.toBe("still waiting");
  });

  it("reports a runtime that fails to start", async () => {
    const { factory } = fakeCodeWorker(() => "hang", { initError: "network down" });
    await expect(runCodeInWorker({ ...base, runtime: "python", workerFactory: factory })).rejects.toThrow("Python runtime couldn't start: network down");
  });

  it("terminates the worker when cancelled, and never starts when already cancelled", async () => {
    const { factory, workers } = fakeCodeWorker(() => "hang");
    const controller = new AbortController();
    const pending = runCodeInWorker({ ...base, workerFactory: factory, signal: controller.signal });
    setTimeout(() => controller.abort(), 10);
    await expect(pending).rejects.toBeInstanceOf(CodeRunCancelled);
    expect(workers[0].terminated).toBe(true);
    await expect(runCodeInWorker({ ...base, workerFactory: factory, signal: controller.signal })).rejects.toBeInstanceOf(CodeRunCancelled);
    expect(workers).toHaveLength(1);
  });

  it("reports a worker crash", async () => {
    const { factory, workers } = fakeCodeWorker(() => "hang");
    const pending = runCodeInWorker({ ...base, workerFactory: factory });
    await Promise.resolve();
    await new Promise((r) => setTimeout(r, 5));
    workers[0].onerror?.({ message: "boom" });
    await expect(pending).rejects.toThrow("worker failed: boom");
  });
});

// ── The adapter ────────────────────────────────────────────────────────────────────────────

function tableEngine(): EngineHandle {
  const headers = ["name", "score"];
  const rows = [["a", 1], ["b", 2], ["c", 3]];
  return {
    query: async (): Promise<EngineQueryResult> => ({ columns: headers.map((n) => ({ name: n, type: "Utf8" })), rowCount: rows.length, rows }),
    queryArrow: async () => ({ columns: [], rowCount: 0 }),
    registerFile: async () => {},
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
  const projectStore = await import("../../../lib/project-store");
  const { useDatasetStore } = await import("../../../lib/dataHub/store/datasetStore");
  const opfs = await import("../../../lib/dataHub/storage/opfs");
  const { runCodeAdapter } = await import("../../../lib/pipelines/adapters/runCodeAdapter");
  const snapshot = await import("../../../lib/pipelines/code/codeSnapshot");
  await projectStore.initProjectStore();
  projectStore.setActiveProjectId("proj-1");
  await useDatasetStore.getState().load("proj-1");
  return { projectStore, useDatasetStore, opfs, runCodeAdapter, snapshot };
}
type Env = Awaited<ReturnType<typeof freshEnv>>;

async function addDataset(env: Env): Promise<ArtifactReference> {
  const dataset = await env.useDatasetStore.getState().addDataset({ name: "scores", kind: "tabular", origin: "data_hub" });
  const stored = await env.opfs.putBlob("proj-1", new File(["name,score\na,1"], "data.csv", { type: "text/csv" }));
  const asset: DatasetAsset = {
    treeId: "", path: "data.csv", parentPath: "", name: "data.csv", nameLower: "data.csv", kind: "file", role: "primary", formatId: "csv",
    blob: { hash: stored.hash, size: stored.size, contentType: "text/csv" }, addedAt: Date.now(),
  };
  const version = await env.useDatasetStore.getState().addVersion(dataset.id, {
    createdBy: "import", assets: [asset], primaryAssetPath: "data.csv", stats: { fileCount: 1, totalBytes: stored.size, rowCount: 3, columnCount: 2 },
  });
  return { kind: "Dataset", projectId: "proj-1", assetId: dataset.id, versionId: version.id };
}

async function trusted(env: Env, config: Omit<RunCodeAdapterConfig, "trust">): Promise<RunCodeAdapterConfig> {
  return { ...config, trust: { codeHash: await env.snapshot.codeContentHash(config), trustedAt: 1 } };
}

const baseConfig: Omit<RunCodeAdapterConfig, "trust"> = {
  projectId: "proj-1", runtime: "javascript", code: "return data.map((r) => ({ ...r, double: r.score * 2 }));", source: { origin: "inline" }, params: { factor: 2 }, timeoutSec: 30,
};

function ctxFor(config: RunCodeAdapterConfig, inputs: Record<string, ArtifactReference>, worker: (runtime: CodeRuntime) => CodeWorkerLike, extra: Partial<ExecuteContext<RunCodeAdapterConfig>> = {}): ExecuteContext<RunCodeAdapterConfig> {
  return { projectId: "proj-1", definitionId: "def-1", runId: "run-1", nodeId: "node-1", attemptId: "a1", config, inputs, runtimeServices: { engine: tableEngine(), codeWorkerFactory: worker }, ...extra };
}

describe("code.runScript", () => {
  beforeEach(() => {
    installLocalStorageShim();
    installOpfsShim();
  });
  afterEach(() => {
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  it("runs trusted code over the rows and publishes what it returns as a new dataset version", async () => {
    const env = await freshEnv();
    const data = await addDataset(env);
    const worker = fakeCodeWorker(jsOk([{ name: "a", score: 1, double: 2 }, { name: "b", score: 2, double: 4 }]));
    const config = await trusted(env, baseConfig);
    const versionsBefore = env.useDatasetStore.getState().datasets[data.assetId!].versionCount;
    const result = await env.runCodeAdapter.execute(ctxFor(config, { data }, worker.factory));
    expect(result.ok).toBe(true);

    // The worker got the rows and a script with the settings in front of it.
    const run = worker.workers[0].runs[0] as { code: string; hubData: unknown[] };
    expect(run.hubData).toEqual([{ name: "a", score: 1 }, { name: "b", score: 2 }, { name: "c", score: 3 }]);
    expect(run.code.startsWith('const data = hubData, params = {"factor":2};')).toBe(true);

    const out = result.outputs.output;
    expect(out.assetId).not.toBe(data.assetId);
    const version = env.useDatasetStore.getState().versions[out.versionId!];
    const asset = await env.useDatasetStore.getState().getAsset(version.treeId, version.primaryAssetPath!);
    expect(asset!.headers).toEqual(["name", "score", "double"]);
    expect(result.diagnostics[0]).toContain("2 row(s), 3 column(s) out");
    // The input dataset is untouched.
    expect(env.useDatasetStore.getState().datasets[data.assetId!].versionCount).toBe(versionsBefore);
  });

  it("refuses to run code that was never trusted or changed after it was", async () => {
    const env = await freshEnv();
    const data = await addDataset(env);
    const worker = fakeCodeWorker(jsOk([{ a: 1 }]));
    const untrusted = await env.runCodeAdapter.execute(ctxFor({ ...baseConfig }, { data }, worker.factory));
    expect(untrusted.ok).toBe(false);
    expect(untrusted.reason).toContain("trust");

    const config = await trusted(env, baseConfig);
    const edited = await env.runCodeAdapter.execute(ctxFor({ ...config, code: "return [];" }, { data }, worker.factory));
    expect(edited.ok).toBe(false);
    expect(edited.reason).toContain("trust");
    expect(worker.workers).toHaveLength(0); // nothing was started

    const v = env.runCodeAdapter.validate;
    expect((await v(config)).ok).toBe(true);
    expect((await v({ ...config, code: "return [];" })).ok).toBe(false);
    expect((await v(baseConfig as RunCodeAdapterConfig)).ok).toBe(false);
  });

  it("changing a setting does not need the code trusted again", async () => {
    const env = await freshEnv();
    const config = await trusted(env, baseConfig);
    expect((await env.runCodeAdapter.validate({ ...config, params: { factor: 99 }, timeoutSec: 5 })).ok).toBe(true);
  });

  it("forwards the script's console output to the job log", async () => {
    const env = await freshEnv();
    const data = await addDataset(env);
    const worker = fakeCodeWorker(() => [{ type: "output", text: "processing" }, { type: "result", data: [{ a: 1 }] }, { type: "done" }]);
    const logs: string[] = [];
    await env.runCodeAdapter.execute(ctxFor(await trusted(env, baseConfig), { data }, worker.factory, { onLog: (l, m) => void logs.push(`${l}:${m}`) }));
    expect(logs).toContain("info:processing");
  });

  it("fails clearly when the script errors, returns nothing, or returns something that isn't rows", async () => {
    const env = await freshEnv();
    const data = await addDataset(env);
    const config = await trusted(env, baseConfig);
    const run = (replies: Reply[]) => env.runCodeAdapter.execute(ctxFor(config, { data }, fakeCodeWorker(() => replies).factory));

    expect((await run([{ type: "error", text: "TypeError: x is not a function" }, { type: "done" }])).reason).toContain("TypeError: x is not a function");
    expect((await run([{ type: "result", data: [] }, { type: "done" }])).reason).toContain("returned no rows");
    expect((await run([{ type: "result", data: [{ a: 1 }, 5] }, { type: "done" }])).reason).toContain("Row 2");
    expect((await run([{ type: "result", data: [{ a: 1 }, [1, 2]] }, { type: "done" }])).reason).toContain("Row 2");
  });

  it("stops and terminates the worker when cancelled, publishing nothing", async () => {
    const env = await freshEnv();
    const data = await addDataset(env);
    const worker = fakeCodeWorker(() => "hang");
    const controller = new AbortController();
    const pending = env.runCodeAdapter.execute(ctxFor(await trusted(env, baseConfig), { data }, worker.factory, { cancellationSignal: controller.signal }));
    // Cancel once the worker exists: a fixed delay races loading the input on a loaded machine.
    const cancelSoon = setInterval(() => {
      if (worker.workers.length === 0) return;
      clearInterval(cancelSoon);
      controller.abort();
    }, 5);
    const result = await pending;
    expect(result.reason).toBe("Cancelled.");
    expect(worker.workers[0].terminated).toBe(true);
    expect(Object.values(env.useDatasetStore.getState().datasets).filter((d) => d.name.endsWith("(code)"))).toHaveLength(0);
  });

  it("runs Python with the settings and Pyodide packages in front of the script", async () => {
    const env = await freshEnv();
    const data = await addDataset(env);
    const worker = fakeCodeWorker(() => [{ type: "data-result", data: [{ name: "a", flag: true }] }, { type: "done" }]);
    const config = await trusted(env, { ...baseConfig, runtime: "python", code: "df = [dict(r, flag=True) for r in df]", packages: ["numpy"], params: { n: 3 } });
    const result = await env.runCodeAdapter.execute(ctxFor(config, { data }, worker.factory));
    expect(result.ok).toBe(true);
    const run = worker.workers[0].runs[0] as { code: string; dataIn: unknown[] };
    expect(run.code).toContain("await _pyodide_js.loadPackage");
    expect(run.code).toContain('params = _json.loads("{\\"n\\":3}")');
    expect(run.code.endsWith("df = [dict(r, flag=True) for r in df]")).toBe(true);
    expect(run.dataIn).toHaveLength(3);
  });

  it("passes the files a JavaScript step depends on to the worker", async () => {
    const env = await freshEnv();
    const data = await addDataset(env);
    const worker = fakeCodeWorker(jsOk([{ a: 1 }]));
    const config = await trusted(env, { ...baseConfig, code: 'return require("./helper")(data);', files: { "helper.js": "module.exports = (d) => d;" }, source: { origin: "project-file", path: "jobs/main.js" } });
    await env.runCodeAdapter.execute(ctxFor(config, { data }, worker.factory));
    expect(worker.workers[0].runs[0]).toMatchObject({ filename: "jobs/main.js", fileContents: { "helper.js": "module.exports = (d) => d;" } });
  });

  it("validates its settings", async () => {
    const env = await freshEnv();
    const config = await trusted(env, baseConfig);
    const v = (patch: Partial<RunCodeAdapterConfig>) => env.runCodeAdapter.validate({ ...config, ...patch });
    expect((await v({ code: "" })).ok).toBe(false);
    expect((await v({ timeoutSec: 0 })).ok).toBe(false);
    expect((await v({ timeoutSec: 601 })).ok).toBe(false);
    expect((await v({ packages: ["bad name!"] })).ok).toBe(false);
    expect((await v({ runtime: "ruby" as unknown as CodeRuntime })).ok).toBe(false);
  });
});

describe("code.runScript with locked packages", () => {
  beforeEach(() => {
    installLocalStorageShim();
    installOpfsShim();
  });
  afterEach(() => {
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  const files: Record<string, string> = {
    "/npm/alpha@1.0.0/+esm": 'import b from"/npm/beta@2.0.0/+esm";export default{b};',
    "/npm/beta@2.0.0/+esm": 'export default "beta";',
  };
  /** A CDN, a device store and address book that the step's package loading is pointed at instead of the real ones. */
  function loading(cdn: Record<string, string> = files) {
    const saved = new Map<string, string>();
    const revoked: string[] = [];
    let made = 0;
    const services: LockServices = {
      fetchText: async (path) => {
        if (!(path in cdn)) throw new Error(`the CDN answered 404 for ${path}`);
        return cdn[path];
      },
      store: { get: async (p) => saved.get(p) ?? null, put: async (p, t) => void saved.set(p, t) },
      createUrl: () => `blob:test/${++made}`,
      revokeUrl: (url) => void revoked.push(url),
    };
    return { services, saved, revoked };
  }
  const lockedConfig = async (env: Env, services: LockServices, patch: Partial<RunCodeAdapterConfig> = {}) => {
    const locked = await lockPackages(["alpha@1.0.0"], services);
    if (!locked.ok) throw new Error(locked.message);
    return trusted(env, { ...baseConfig, code: 'return data.map((r) => ({ ...r, b: require("alpha").b }));', packages: ["alpha@1.0.0"], packageLock: locked.lock, ...patch });
  };
  const runtimeWith = (worker: ReturnType<typeof fakeCodeWorker>, packageLoading: LockServices) => ({ runtimeServices: { engine: tableEngine(), codeWorkerFactory: worker.factory, packageLoading } });

  it("hands the worker verified addresses for the packages, and releases them after the run", async () => {
    const env = await freshEnv();
    const data = await addDataset(env);
    const cdn = loading();
    const config = await lockedConfig(env, cdn.services);
    const worker = fakeCodeWorker(jsOk([{ name: "a", score: 1, b: "beta" }]));
    const result = await env.runCodeAdapter.execute(ctxFor(config, { data }, worker.factory, runtimeWith(worker, cdn.services)));
    expect(result.ok).toBe(true);
    const run = worker.workers[0].runs[0] as { packages: string[]; packageUrls: Record<string, string> };
    expect(run.packages).toEqual(["alpha@1.0.0"]);
    expect(Object.keys(run.packageUrls)).toEqual(["alpha@1.0.0"]);
    expect(run.packageUrls["alpha@1.0.0"]).toMatch(/^blob:test\//);
    expect(cdn.revoked).toHaveLength(2); // both modules' addresses released once the run is over
  });

  it("gives the worker no addresses when the packages aren't locked", async () => {
    const env = await freshEnv();
    const data = await addDataset(env);
    const worker = fakeCodeWorker(jsOk([{ a: 1 }]));
    const config = await trusted(env, { ...baseConfig, packages: ["alpha@1.0.0"] });
    await env.runCodeAdapter.execute(ctxFor(config, { data }, worker.factory));
    const run = worker.workers[0].runs[0];
    expect(run).toMatchObject({ packages: ["alpha@1.0.0"] });
    expect(run).not.toHaveProperty("packageUrls");
  });

  it("stops before starting a worker when the CDN's code no longer matches the lock", async () => {
    const env = await freshEnv();
    const data = await addDataset(env);
    const config = await lockedConfig(env, loading().services);
    const worker = fakeCodeWorker(jsOk([{ a: 1 }]));
    const changed = loading({ ...files, "/npm/beta@2.0.0/+esm": 'export default "changed";' });
    const result = await env.runCodeAdapter.execute(ctxFor(config, { data }, worker.factory, runtimeWith(worker, changed.services)));
    expect(result.ok).toBe(false);
    expect(result.reason).toContain("now serves different code");
    expect(worker.workers).toHaveLength(0);
  });

  it("does not need the code trusted again when a lock is added, and refuses a lock that doesn't fit the packages", async () => {
    const env = await freshEnv();
    const plain = await trusted(env, { ...baseConfig, packages: ["alpha@1.0.0"] });
    const cdn = loading();
    const locked = await lockPackages(["alpha@1.0.0"], cdn.services);
    if (!locked.ok) throw new Error(locked.message);
    const withLock = { ...plain, packageLock: locked.lock };
    expect(await isCodeTrusted(withLock, withLock.trust)).toBe(true); // same trust hash: the lock only pins the same packages
    expect((await env.runCodeAdapter.validate(withLock)).ok).toBe(true);

    const other = await env.runCodeAdapter.validate({ ...withLock, packages: ["beta@2.0.0"] });
    expect(other.ok).toBe(false);
    expect(other.issues.map((i) => i.message).join(" ")).toContain("lock");
    const python = await env.runCodeAdapter.validate({ ...withLock, runtime: "python", packages: ["numpy"] });
    expect(python.ok).toBe(false);
    expect(python.issues[0].message).toContain("only applies to JavaScript");
    const malformed = await env.runCodeAdapter.validate({ ...withLock, packageLock: { "alpha@1.0.0": { "https://evil.example/x.js": "nope" } } });
    expect(malformed.ok).toBe(false);
  });
});

describe("code.runScript with a locked Python copy", () => {
  beforeEach(() => {
    installLocalStorageShim();
    installOpfsShim();
  });
  afterEach(() => {
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  const RUNTIME = "https://cdn.jsdelivr.net/pyodide/v0.26.4/full/pyodide.js";
  const WHEEL = "https://files.pythonhosted.org/packages/40/44/tabulate-0.9.0-py3-none-any.whl";
  const HASH = `sha256-${"b".repeat(64)}`;
  const pythonLock = { [RUNTIME]: HASH, [WHEEL]: HASH };
  const pyConfig = { ...baseConfig, runtime: "python" as const, code: "df = [dict(r, flag=True) for r in df]", packages: ["tabulate==0.9.0"], pythonLock };

  /** What the page-side locking does, recorded: a seam in place of Cache Storage and the real keeping worker. */
  function locking(verify: { ok: true; files: number } | { ok: false; message: string } = { ok: true, files: 2 }, begin: { ok: true } | { ok: false; message: string } = { ok: true }) {
    const calls: string[] = [];
    return {
      calls,
      services: {
        verify: async (lock: Record<string, string>) => {
          calls.push(`verify ${Object.keys(lock).length}`);
          return verify;
        },
        begin: async (keys: string[], ttlMs: number) => {
          calls.push(`begin ${keys.length} ${ttlMs}`);
          return begin.ok ? { ok: true as const, run: { id: "strict-1" } } : begin;
        },
        end: async (run: { id: string }) => void calls.push(`end ${run.id}`),
      },
    };
  }
  const servicesFor = (worker: { factory: (runtime: CodeRuntime) => CodeWorkerLike }, l: ReturnType<typeof locking>) => ({ runtimeServices: { engine: tableEngine(), codeWorkerFactory: worker.factory, pythonLocking: l.services } });

  it("checks every file against the lock, locks the keeping worker for the run (longer than the step may take), and ends it after", async () => {
    const env = await freshEnv();
    const data = await addDataset(env);
    const worker = fakeCodeWorker(jsOk([{ name: "a", score: 1, flag: true }]));
    const l = locking();
    const config = await trusted(env, pyConfig);
    const result = await env.runCodeAdapter.execute(ctxFor(config, { data }, worker.factory, servicesFor(worker, l)));
    expect(result.ok).toBe(true);
    expect(l.calls).toEqual(["verify 2", `begin 2 ${30 * 1000 + 10 * 60_000}`, "end strict-1"]);
    expect(worker.workers).toHaveLength(1);
  });

  it("does not start Python when a file changed or is missing, and says which", async () => {
    const env = await freshEnv();
    const data = await addDataset(env);
    const worker = fakeCodeWorker(jsOk([{ a: 1 }]));
    const l = locking({ ok: false, message: "files.pythonhosted.org/…/tabulate.whl is not what this step was locked to" });
    const config = await trusted(env, pyConfig);
    const result = await env.runCodeAdapter.execute(ctxFor(config, { data }, worker.factory, servicesFor(worker, l)));
    expect(result.ok).toBe(false);
    expect(result.reason).toContain("is not what this step was locked to");
    expect(worker.workers).toHaveLength(0);
    expect(l.calls).toEqual(["verify 2"]); // never went strict
  });

  it("does not start Python when the keeping worker won't lock, and ends the lock even when the script fails", async () => {
    const env = await freshEnv();
    const data = await addDataset(env);
    const config = await trusted(env, pyConfig);
    const refusing = locking({ ok: true, files: 2 }, { ok: false, message: "The worker that keeps Python offline didn't acknowledge the lock, so the step was not run." });
    const noWorker = fakeCodeWorker(jsOk([{ a: 1 }]));
    const refused = await env.runCodeAdapter.execute(ctxFor(config, { data }, noWorker.factory, servicesFor(noWorker, refusing)));
    expect(refused.ok).toBe(false);
    expect(refused.reason).toContain("didn't acknowledge");
    expect(noWorker.workers).toHaveLength(0);

    const failing = locking();
    const crash = fakeCodeWorker(() => [{ type: "error", text: "NameError: boom" }, { type: "done" }]);
    const failed = await env.runCodeAdapter.execute(ctxFor(config, { data }, crash.factory, servicesFor(crash, failing)));
    expect(failed.ok).toBe(false);
    expect(failing.calls.at(-1)).toBe("end strict-1"); // a failed script does not leave Python locked
  });

  it("does nothing special for a step without a lock, or for JavaScript", async () => {
    const env = await freshEnv();
    const data = await addDataset(env);
    const l = locking();
    const python = await trusted(env, { ...pyConfig, pythonLock: undefined });
    const pyWorker = fakeCodeWorker(jsOk([{ a: 1 }]));
    expect((await env.runCodeAdapter.execute(ctxFor(python, { data }, pyWorker.factory, servicesFor(pyWorker, l)))).ok).toBe(true);
    const js = await trusted(env, baseConfig);
    const jsWorker = fakeCodeWorker(jsOk([{ a: 1 }]));
    expect((await env.runCodeAdapter.execute(ctxFor(js, { data }, jsWorker.factory, servicesFor(jsWorker, l)))).ok).toBe(true);
    expect(l.calls).toEqual([]);
  });

  it("runs a locked step alone: one that is already running finishes first, and an unlocked one that arrives waits", async () => {
    const env = await freshEnv();
    const data = await addDataset(env);
    const log: string[] = [];
    const named = (name: string) =>
      fakeCodeWorker((): Reply[] => {
        log.push(`run ${name}`);
        return [{ type: "result", data: [{ a: 1 }] }, { type: "done" }];
      });
    const plainConfig = await trusted(env, { ...pyConfig, pythonLock: undefined });
    const lockedConfig = await trusted(env, pyConfig);
    const l = locking();
    const a = named("a");
    const b = named("locked");
    const c = named("c");
    await Promise.all([
      env.runCodeAdapter.execute(ctxFor(plainConfig, { data }, a.factory, servicesFor(a, l))),
      env.runCodeAdapter.execute(ctxFor(lockedConfig, { data }, b.factory, servicesFor(b, l))),
      env.runCodeAdapter.execute(ctxFor(plainConfig, { data }, c.factory, servicesFor(c, l))),
    ]);
    expect(log).toEqual(["run a", "run locked", "run c"]);
  });

  it("is refused at validation when the lock is for the wrong language or is not a lock", async () => {
    const env = await freshEnv();
    const ok = await trusted(env, pyConfig);
    expect((await env.runCodeAdapter.validate(ok)).ok).toBe(true);
    const js = await env.runCodeAdapter.validate({ ...ok, runtime: "javascript", packages: undefined });
    expect(js.ok).toBe(false);
    expect(js.issues[0].message).toContain("only applies to Python");
    expect((await env.runCodeAdapter.validate({ ...ok, pythonLock: { "https://evil.example/x.whl": HASH } })).ok).toBe(false);
    expect((await env.runCodeAdapter.validate({ ...ok, pythonLock: { [WHEEL]: "md5-nope" } })).ok).toBe(false);
    expect((await env.runCodeAdapter.validate({ ...ok, pythonLock: {} })).ok).toBe(false);
  });

  it("does not need the code trusted again when a Python lock is added", async () => {
    const env = await freshEnv();
    const plain = await trusted(env, { ...pyConfig, pythonLock: undefined });
    const withLock = { ...plain, pythonLock };
    expect(await isCodeTrusted(withLock, withLock.trust)).toBe(true);
  });
});
